(() => {
  'use strict';

  // Native AAC encoders add a few milliseconds of priming and tail padding.
  // Stage just the short audio track so its packets can be trimmed to the
  // same presentation timeline as the video.
  async function encodeAac(media, track, duration, signal) {
    const target = new media.BufferTarget();
    const staging = new media.Output({target, format:new media.Mp4OutputFormat()});
    const audio = new media.AudioSampleSource({codec:'aac', bitrate:192_000});
    staging.addAudioTrack(audio);
    try {
      await staging.start();
      const sink = new media.AudioSampleSink(track);
      for await (const sample of sink.samples(0, duration)) {
        try {
          signal.throwIfAborted();
          await audio.add(sample);
        } finally { sample.close(); }
      }
      audio.close();
      await staging.finalize();
      return new media.Input({source:new media.BufferSource(target.buffer), formats:[media.MP4]});
    } finally {
      if (staging.state === 'started') await staging.cancel();
    }
  }

  // Copy packet timestamps from the input container, including leading silence
  // and codec priming. Sound stays on the source clock while paint renders.
  async function prepareAudio(media, output, track, duration, signal) {
    const codec = await track.getCodec();
    const metadata = {
      name: (await track.getName()) || undefined,
      languageCode: await track.getLanguageCode(),
      disposition: await track.getDisposition(),
    };
    const audioConfig = {
      numberOfChannels: await track.getNumberOfChannels(),
      sampleRate: await track.getSampleRate(),
    };
    const convertToAac = codec !== 'aac' && await media.canEncodeAudio('aac', audioConfig) && await track.canDecode();
    const outputCodec = convertToAac ? 'aac' : codec;
    if (!output.format.getSupportedAudioCodecs().includes(outputCodec)) {
      throw Error('This browser couldn’t preserve the audio in that video. Try an MP4 with AAC audio.');
    }
    const audio = new media.EncodedAudioPacketSource(outputCodec);
    output.addAudioTrack(audio, metadata);
    return async () => {
      const converted = convertToAac ? await encodeAac(media, track, duration, signal) : null;
      try {
        const readable = converted ? await converted.getPrimaryAudioTrack() : track;
        const decoderConfig = await readable?.getDecoderConfig();
        if (!decoderConfig) throw Error('Couldn’t read the original audio track.');
        const sink = new media.EncodedPacketSink(readable);
        for await (const packet of sink.packets()) {
          signal.throwIfAborted();
          if (packet.timestamp >= duration) break;
          const length = Math.min(packet.duration, duration - packet.timestamp);
          await audio.add(length === packet.duration ? packet : packet.clone({duration:length}), {decoderConfig});
        }
        audio.close();
      } finally {
        converted?.dispose();
      }
    };
  }

  async function exportVideo({file, duration, frames, frameCount, signal, onFrame}) {
    signal.throwIfAborted();
    const media = await import(window.ClownAssets.url('assets/effects/mediabunny.min.mjs'));
    const input = new media.Input({source:new media.BlobSource(file), formats:[media.MP4, media.QTFF, media.WEBM, media.MATROSKA]});
    const output = new media.Output({target:new media.BufferTarget(), format:new media.Mp4OutputFormat({fastStart:'in-memory'})});
    const iterator = frames[Symbol.asyncIterator]();
    try {
      const first = await iterator.next();
      if (first.done) throw Error('Couldn’t find a video frame to export.');
      const {width, height} = first.value.canvas;
      const frameRate = frameCount / duration;
      const config = {width, height, frameRate, bitrate:Math.max(900_000, Math.round(width * height * frameRate * 0.23))};
      const codec = await media.getFirstEncodableVideoCodec(['avc','vp9'], config);
      if (!codec) throw Error('MP4 encoding is unavailable in this browser. Try a current version of Safari, Chrome, or Edge.');
      const video = new media.VideoSampleSource({codec, bitrate:config.bitrate});
      output.addVideoTrack(video, {frameRate});
      const pumps = [];
      for (const track of await input.getAudioTracks()) {
        pumps.push(await prepareAudio(media, output, track, duration, signal));
      }
      signal.throwIfAborted();
      await output.start();

      async function writeVideo() {
        let frame = first, time = 0, count = 0;
        while (!frame.done) {
          signal.throwIfAborted();
          const {canvas, delay} = frame.value;
          const end = count + 1 === frameCount ? duration : time + delay / 1000;
          const sample = new media.VideoSample(canvas, {timestamp:time, duration:end - time});
          try { await video.add(sample); } finally { sample.close(); }
          time = end;
          count++;
          onFrame?.(count, frameCount);
          frame = await iterator.next();
        }
        if (count !== frameCount) throw Error('The video ended before all frames could be saved.');
        video.close();
      }

      await Promise.all([writeVideo(), ...pumps.map(pump => pump())]);
      signal.throwIfAborted();
      await output.finalize();
      return new Blob([output.target.buffer], {type:'video/mp4'});
    } finally {
      if (output.state === 'started') await output.cancel();
      input.dispose();
      await iterator.return?.();
    }
  }

  window.ClownMp4 = {exportVideo};
})();
