(() => {
  'use strict';

  // All paint shapes are measured in eye-to-eye distances.
  const shapes = {
    eyePeak: new Path2D('M -.215 -.092 Q -.09 -.15 -.016 -.49 Q -.002 -.552 .014 -.49 Q .077 -.215 .206 -.104 Q .232 -.075 .193 -.087 Q 0 -.156 -.188 -.074 Q -.233 -.053 -.215 -.092 Z'),
    underEye: new Path2D('M -.182 .087 Q -.01 .147 .168 .079 Q .186 .077 .164 .098 Q .057 .17 .011 .346 Q -.004 .38 -.016 .341 Q -.061 .183 -.177 .106 Q -.2 .083 -.182 .087 Z'),
    brow: new Path2D('M -.224 -.278 Q -.084 -.474 .085 -.39 Q .159 -.35 .184 -.3 Q .175 -.287 .141 -.314 Q -.017 -.447 -.172 -.285 Q -.225 -.23 -.224 -.278 Z'),
    tear: new Path2D('M 0 0 C -.009 .054 -.07 .128 -.068 .176 C -.064 .263 .077 .263 .068 .17 C .06 .123 .021 .065 0 0 Z'),
    star: new Path2D('M 0 -.28 L .064 -.078 .271 -.076 .106 .047 .164 .244 0 .128 -.164 .244 -.106 .047 -.271 -.076 -.064 -.078 Z'),
    maskTop: new Path2D('M -.34 0 L -.065 -.59 .388 -.035 Q .014 -.238 -.34 0 Z'),
    maskBottom: new Path2D('M -.34 0 Q .01 .208 .388 -.035 L .095 .497 Z'),
    maskFacet: new Path2D('M -.065 -.59 L .388 -.035 Q .177 -.157 .042 -.132 Z'),
    lozenge: new Path2D('M 0 -.085 L .055 0 0 .085 -.055 0 Z'),
    heart: new Path2D('M 0 .175 C -.039 .117 -.204 .042 -.204 -.059 C -.204 -.163 -.057 -.207 0 -.084 C .07 -.208 .205 -.152 .199 -.052 C .194 .034 .065 .13 0 .175 Z'),
    scallopTop: new Path2D('M -.28 -.048 C -.395 -.19 -.298 -.327 -.202 -.288 C -.247 -.478 -.069 -.532 .003 -.398 C .077 -.588 .26 -.523 .252 -.374 C .435 -.442 .472 -.232 .333 -.175 Q .298 -.113 .286 -.05 Q .082 -.204 -.116 -.123 Q -.224 -.09 -.28 -.048 Z'),
    scallopBottom: new Path2D('M -.215 .08 Q .046 .179 .284 .05 C .378 .14 .305 .257 .218 .218 C .203 .356 .074 .337 .035 .251 C -.068 .357 -.189 .25 -.146 .176 Q -.224 .174 -.215 .08 Z'),
    petal: new Path2D('M -.045 .003 C -.052 -.084 -.107 -.187 -.055 -.26 C -.027 -.309 .009 -.333 .038 -.297 C .155 -.161 .059 -.087 .042 .008 Q 0 -.009 -.045 .003 Z'),
    petalVein: new Path2D('M -.012 -.047 Q -.018 -.167 .012 -.22 Q .016 -.131 .013 -.056 Z'),
    crescent: new Path2D('M -.16 -.48 C .09 -.61 .39 -.43 .40 -.14 C .423 .094 .26 .284 .048 .30 C .201 .186 .261 .050 .235 -.119 C .209 -.313 .052 -.475 -.16 -.48 Z'),
    moonRim: new Path2D('M -.115 -.491 C .061 -.54 .237 -.465 .320 -.314 C .201 -.440 .061 -.483 -.115 -.491 Z'),
    twinkle: new Path2D('M 0 -1 Q .085 -.15 .78 0 Q .13 .11 0 1 Q -.09 .15 -.78 0 Q -.13 -.11 0 -1 Z'),
    candyBrow: new Path2D('M -.274 -.13 C -.14 -.28 .077 -.275 .183 -.367 Q .268 -.444 .302 -.516 C .335 -.304 .207 -.145 .039 -.148 Q -.164 -.168 -.274 -.097 Z'),
    candyStripe: new Path2D('M -.048 .02 L .031 .02 L .257 -.57 L .172 -.57 Z'),
    mintVane: new Path2D('M 0 0 C .108 -.292 .22 -.736 0 -1 A 1 1 0 0 1 .588 -.809 C .62 -.46 .222 -.210 0 0 Z'),
    cloverStem: new Path2D('M -.025 -.022 C .006 .033 .104 .117 .253 .107 Q .27 .108 .26 .124 C .120 .177 -.027 .075 -.048 .004 Z'),
    cloverLeaf: new Path2D('M 0 .008 C -.054 -.098 -.17 -.115 -.156 -.207 C -.145 -.285 -.059 -.292 -.007 -.228 C .053 -.305 .15 -.275 .158 -.202 C .170 -.11 .059 -.092 0 .008 Z')
  };

  // Absolute coordinate pairs let us project the lip curves as one continuous outline.
  const lips = Object.fromEntries(Object.entries({
    upperSmile: 'M -.582 -.181 C -.516 -.159 -.482 -.053 -.348 -.022 C -.22 .005 -.142 -.112 -.044 -.074 Q 0 -.046 .045 -.074 C .147 -.111 .223 .004 .35 -.023 C .468 -.046 .522 -.151 .58 -.182 C .542 -.072 .487 .038 .352 .044 C .213 .048 .137 -.035 .047 -.014 Q 0 .006 -.044 -.014 C -.142 -.037 -.218 .049 -.351 .044 C -.48 .045 -.552 -.07 -.582 -.181 Z',
    lowerSmile: 'M -.353 .033 C -.218 .063 -.156 .086 0 .089 C .159 .086 .237 .056 .35 .035 C .259 .10 .166 .166 .003 .168 C -.161 .166 -.265 .108 -.353 .033 Z',
    budUpper: 'M -.24 -.004 Q -.18 -.017 -.137 -.094 Q -.062 -.219 .003 -.102 Q .073 -.22 .143 -.086 Q .178 -.021 .237 -.004 Q .116 -.035 .044 -.02 Q 0 -.005 -.046 -.02 Q -.143 -.034 -.24 -.004 Z',
    budLower: 'M -.184 .033 Q .003 .109 .184 .032 Q .104 .16 .006 .202 Q -.093 .164 -.184 .033 Z'
  }).map(([name, outline]) => [name, { outline, flat: new Path2D(outline) }]));

  function faceTurn(nose, mouth) {
    // Four marks cannot distinguish pitch, expression and facial asymmetry.
    // Use only lateral evidence in the eye frame, and taper off if the marks disagree.
    if (nose.y <= 0 || mouth.y <= nose.y) return 0;
    const direction = Math.sign(nose.x);
    const tipOffset = Math.abs(nose.x);
    const mouthSupport = direction * mouth.x;
    const offset = 0.75 * tipOffset + 0.25 * Math.min(tipOffset, mouthSupport);
    const strength = Math.max(0, Math.min(1, (offset - 0.09) / 0.29));
    const agreement = Math.max(0, Math.min(1, (mouthSupport + 0.16) / 0.12));
    return direction * strength * (1.3 - 0.3 * strength) * agreement;
  }

  function sideWidth(side, turn) {
    // The side the nose points toward is the far side of the face.
    const far = side * turn;
    return 1 - far * (far > 0 ? 0.36 : 0.10);
  }

  function sizeFactor(value) {
    return Number.isFinite(value) ? Math.max(0.4, Math.min(2, value)) : 1;
  }

  // Compose the user's correction in face axes, before mirroring either eye.
  // The translation keeps the four editable guides fixed under rotation and shear.
  function featureMatrix(edit, center) {
    if (!edit) return null;
    const radians = Math.PI/180;
    const rotation = Number.isFinite(edit.rotation) ? bounded(edit.rotation,-180,180)*radians : 0;
    const shear = Number.isFinite(edit.skew) ? Math.tan(bounded(edit.skew,-45,45)*radians) : 0;
    if (!rotation && !shear) return null;
    const a = Math.cos(rotation), b = Math.sin(rotation), c = a*shear-b, d = b*shear+a;
    return [a,b,c,d,center.x-a*center.x-c*center.y,center.y-b*center.x-d*center.y];
  }

  function projectLipX(x, turn) {
    // A rounded absolute value keeps the derivative smooth through the fixed lip center.
    return x * (1 - 0.09 * Math.abs(turn)) - 0.23 * turn * (Math.hypot(x, 0.065) - 0.065);
  }

  function lipPath(lip, turn) {
    if (!turn) return lip.flat;
    const outline = lip.outline.replace(/(-?[\d.]+)\s+(-?[\d.]+)/g,
      (_, x, y) => projectLipX(Number(x), turn) + ' ' + y);
    return new Path2D(outline);
  }

  function pigment(ctx, path, color) {
    ctx.save();
    ctx.fillStyle = color;
    ctx.globalAlpha *= 0.98;
    ctx.fill(path);
    ctx.globalCompositeOperation = 'multiply';
    ctx.globalAlpha *= 0.4;
    ctx.fill(path);
    ctx.restore();
  }

  function wash(ctx, x, y, radiusX, radiusY, stops) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(radiusX, radiusY);
    const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    for (const [position, color] of stops) gradient.addColorStop(position, color);
    ctx.fillStyle = gradient;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  }

  function dab(ctx, x, y, radius, color) {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  }

  function moonEye(ctx) {
    pigment(ctx, shapes.crescent, '#393063');
    pigment(ctx, shapes.moonRim, '#a894d0');
    dab(ctx, .313, -.169, .017, '#f7d778');
  }

  function moonCheek(ctx, side) {
    ctx.scale(side * .125, .125);
    pigment(ctx, shapes.twinkle, '#efbc50');
    ctx.translate(1.05, -.56);
    ctx.scale(.52, .52);
    pigment(ctx, shapes.twinkle, '#ffe1a2');
    dab(ctx, -.12, 2.12, .32, '#d79c41');
  }

  function peppermintEye(ctx) {
    pigment(ctx, shapes.candyBrow, '#fff0d6');
    ctx.clip(shapes.candyBrow);
    // Clip the bands to a single swept brushstroke so its tapered ends stay crisp.
    ctx.translate(-.32, 0);
    for (let i = 0; i < 5; i++) {
      pigment(ctx, shapes.candyStripe, '#c92e47');
      ctx.translate(.155, 0);
    }
  }

  function peppermintCheek(ctx, side) {
    ctx.scale(side * .166, .157);
    dab(ctx, 0, 0, 1, '#fff0d6');
    for (let i = 0; i < 5; i++) {
      pigment(ctx, shapes.mintVane, '#cd3448');
      ctx.rotate(2 * Math.PI / 5);
    }
  }

  function luckyEye(ctx) {
    ctx.translate(.022, -.24);
    pigment(ctx, shapes.cloverStem, '#246a49');
    const leaves = [[-1.25, '#198554'], [1.18, '#177d51'], [-.04, '#32935b']];
    for (const [angle, color] of leaves) {
      ctx.save();
      ctx.rotate(angle);
      pigment(ctx, shapes.cloverLeaf, color);
      ctx.restore();
    }
    dab(ctx, 0, -.008, .020, '#e9bd53');
  }

  function luckyCheek(ctx, side) {
    ctx.scale(side, 1);
    dab(ctx, -.10, .04, .034, '#eab751');
    dab(ctx, -.011, -.046, .043, '#f6cd68');
    dab(ctx, .084, .021, .032, '#d99a3a');
    dab(ctx, .153, -.055, .022, '#edc165');
  }

  const motifs = {
    moonbeam: { eye: moonEye, cheek: moonCheek },
    peppermint: { eye: peppermintEye, cheek: peppermintCheek },
    lucky: { eye: luckyEye, cheek: luckyCheek }
  };

  function cheeks(ctx, nose, mouth, style, turn, size, mesh, eyeVisibility) {
    const rose = [[0, 'rgba(211,39,55,.75)'], [.55, 'rgba(223,54,70,.45)'], [1, 'rgba(218,46,62,0)']];
    const ochre = [[0, 'rgba(209,91,31,.68)'], [.55, 'rgba(225,119,53,.45)'], [1, 'rgba(225,119,53,0)']];
    const golden = [[0, 'rgba(249,129,39,.76)'], [.55, 'rgba(247,145,38,.56)'], [1, 'rgba(255,154,52,0)']];
    for (const side of [-1, 1]) {
      const index = side < 0 ? 0 : 1;
      if (!eyeVisibility[index]) continue;
      const cheek = mesh?.cheeks[index];
      const x = cheek?.x ?? (side * 0.5 + (nose.x + mouth.x) * 0.25) * 1.04 - 0.075 * turn;
      const y = cheek?.y ?? nose.y * 0.62 + mouth.y * 0.25;
      ctx.save();
      ctx.globalAlpha *= eyeVisibility[index];
      if (cheek || turn || size !== 1) {
        ctx.translate(x, y);
        ctx.scale(size * (cheek?.width ?? sideWidth(side, turn)), size);
        ctx.translate(-x, -y);
      }
      if (motifs[style]) {
        ctx.translate(x - side * 0.045, y);
        motifs[style].cheek(ctx, side);
      } else if (style === 'harlequin') {
        ctx.translate(x + side * 0.052, y);
        pigment(ctx, shapes.lozenge, side < 0 ? '#98263e' : '#39263c');
        ctx.translate(0.078 * side, 0.087);
        ctx.scale(0.65, 0.65);
        pigment(ctx, shapes.lozenge, side < 0 ? '#39263c' : '#98263e');
      } else if (style === 'bubblegum') {
        ctx.translate(x + side * 0.04, y);
        ctx.rotate(side * 0.23);
        pigment(ctx, shapes.heart, '#f24d8c');
        dab(ctx, -0.095, -0.071, 0.023, '#ffd7df');
      } else {
        const tone = style === 'sunburst' ? golden : style === 'rodeo' ? ochre : rose;
        wash(ctx, x, y, 0.255, 0.195, tone);
        if (style === 'sunburst') {
          dab(ctx, x - side * 0.089, y + 0.003, 0.025, '#f5cd65');
          dab(ctx, x + side * 0.019, y - 0.042, 0.030, '#f5cd65');
          dab(ctx, x + side * 0.089, y + 0.042, 0.020, '#bb552a');
        } else if (style === 'rodeo') {
          dab(ctx, x - side * 0.063, y + 0.002, 0.020, '#97351e');
          dab(ctx, x + side * 0.007, y - 0.046, 0.017, '#97351e');
          dab(ctx, x + side * 0.064, y + 0.014, 0.018, '#97351e');
        }
      }
      ctx.restore();
    }
  }

  function harlequinEye(ctx, side) {
    const ruby = side > 0;
    if (ruby) {
      ctx.scale(0.95, 0.69);
      ctx.transform(1, 0, -0.28, 1, 0, 0);
    }
    pigment(ctx, shapes.maskTop, ruby ? '#bb294e' : '#39213e');
    pigment(ctx, shapes.maskBottom, ruby ? '#862037' : '#57284f');
    pigment(ctx, shapes.maskFacet, ruby ? '#ef6074' : '#7d466e');
    ctx.translate(-0.071, -0.675);
    ctx.scale(0.65, 0.65);
    pigment(ctx, shapes.lozenge, ruby ? '#4e2642' : '#be3657');
  }

  function bubblegumEye(ctx, side) {
    const pink = '#ff83b8';
    const blue = '#6dceeb';
    pigment(ctx, shapes.scallopTop, side < 0 ? pink : blue);
    pigment(ctx, shapes.scallopBottom, side < 0 ? blue : pink);
    dab(ctx, 0.12, -0.403, 0.039, '#fff4dc');
    dab(ctx, 0.215, -0.31, 0.022, '#fff4dc');
    dab(ctx, 0.35, -0.51, 0.045, side < 0 ? blue : pink);
  }

  function sunburstEye(ctx) {
    // Each petal starts on an ellipse around the open eye.
    for (let i = 0; i < 10; i++) {
      const angle = i * Math.PI / 5;
      const vertical = Math.cos(angle);
      ctx.save();
      ctx.translate(Math.sin(angle) * 0.245, -vertical * 0.115);
      ctx.rotate(angle);
      const length = 0.53 + Math.abs(vertical) * (vertical > 0 ? 0.76 : 0.41);
      ctx.scale(0.92, length);
      pigment(ctx, shapes.petal, i % 2 ? '#f89a25' : '#ffca36');
      pigment(ctx, shapes.petalVein, '#d76c22');
      ctx.restore();
    }
  }

  function fittedEyeWidth(lidSpan) {
    return bounded(lidSpan / 0.435, 0.44, 1.46);
  }

  function paintEye(ctx, pos, side, style, turn, size, eye, croppedReach) {
    ctx.save();
    ctx.translate(pos.x, pos.y);
    if (eye) ctx.rotate(eye.angle);
    // Keep the stamp fitted to the same eyelid while its center crosses the crop.
    const width = eye?.width ?? (croppedReach > 0 ? fittedEyeWidth(2*croppedReach) : sideWidth(side, turn));
    ctx.scale(side * width * size, size);
    if (eye) ctx.translate(0, eye.lidOffset);
    if (motifs[style]) {
      motifs[style].eye(ctx);
    } else if (style === 'classic') {
      pigment(ctx, shapes.eyePeak, '#087e93');
      pigment(ctx, shapes.underEye, '#178ea1');
    } else if (style === 'pierrot') {
      pigment(ctx, shapes.brow, '#231e24');
      if (side === 1) {
        ctx.translate(0.065, 0.112);
        ctx.rotate(-0.08);
        pigment(ctx, shapes.tear, '#262330');
        dab(ctx, -0.023, 0.171, 0.012, 'rgba(255,248,232,.75)');
      }
    } else if (style === 'harlequin') {
      harlequinEye(ctx, side);
    } else if (style === 'bubblegum') {
      bubblegumEye(ctx, side);
    } else if (style === 'sunburst') {
      sunburstEye(ctx);
    } else {
      // Set the stars above the lash line so the eye remains visible.
      ctx.translate(0.04, -0.265);
      ctx.rotate(0.12);
      pigment(ctx, shapes.star, '#b43a28');
      ctx.scale(0.63, 0.63);
      pigment(ctx, shapes.star, '#f5b947');
    }
    ctx.restore();
  }

  const nosePaints = {
    classic:   { rx: 0.202, ry: 0.173, rgb: [230, 52, 57],  highlight: '255,157,131' },
    pierrot:   { rx: 0.113, ry: 0.086, rgb: [54, 46, 55],   highlight: '168,151,157' },
    harlequin: { rx: 0.135, ry: 0.104, rgb: [146, 37, 72],  highlight: '248,143,156' },
    bubblegum: { rx: 0.219, ry: 0.181, rgb: [242, 91, 157], highlight: '255,202,213' },
    sunburst:  { rx: 0.211, ry: 0.166, rgb: [246, 124, 49], highlight: '255,206,131' },
    rodeo:     { rx: 0.202, ry: 0.173, rgb: [216, 64, 46],  highlight: '253,161,120' },
    moonbeam:  { rx: 0.153, ry: 0.126, rgb: [142, 95, 155], highlight: '231,193,227' },
    peppermint: { rx: 0.197, ry: 0.161, rgb: [208, 42, 64],  highlight: '255,167,162' },
    lucky:     { rx: 0.176, ry: 0.143, rgb: [33, 133, 86],   highlight: '170,217,139' }
  };
  const noseBrushes = new Map();

  // Stamp a softly tapered patch over the tip. The outer wash follows the
  // thicker lower tip and turns upward at the wings. Build it once per color.
  function noseBrush(paint) {
    if (noseBrushes.has(paint)) return noseBrushes.get(paint);
    const stamp = document.createElement('canvas');
    const edge = stamp.width = stamp.height = 192;
    const ctx = stamp.getContext('2d');
    const pixels = ctx.createImageData(edge, edge);
    for (let row = 0; row < edge; row++) {
      const y = ((row + 0.5) / edge - 0.5) * 2.2;
      for (let col = 0; col < edge; col++) {
        const x = ((col + 0.5) / edge - 0.5) * 2.2;
        const radius = Math.hypot(x / (1 + 0.17 * y), y + 0.11 * x * x);
        const rim = bounded((1 - radius) / 0.13, 0, 1);
        const i = (row * edge + col) * 4;
        pixels.data[i] = paint.rgb[0];
        pixels.data[i + 1] = paint.rgb[1];
        pixels.data[i + 2] = paint.rgb[2];
        pixels.data[i + 3] = 254 * rim * rim * (3 - 2 * rim);
      }
    }
    ctx.putImageData(pixels, 0, 0);
    noseBrushes.set(paint, stamp);
    return stamp;
  }

  function paintNose(ctx, nose, style, size, surface, light, transform) {
    const paint = nosePaints[style] || nosePaints.classic;
    const angle = surface?.angle || 0;
    const width = paint.rx * (surface?.width || 1);
    const height = paint.ry * (surface?.height || 1);
    ctx.save();
    if (transform) ctx.transform(...transform);
    ctx.translate(nose.x, nose.y);
    ctx.rotate(angle);
    ctx.scale(width * size, height * size);
    ctx.drawImage(noseBrush(paint), -1.1, -1.1, 2.2, 2.2);

    if (light && light.strength > 0) {
      // Convert the photographed light direction from face axes into brush space.
      // Invert the manual transform too. Both rotation and shear have unit determinant.
      const lx = transform ? transform[3]*light.x-transform[2]*light.y : light.x;
      const ly = transform ? transform[0]*light.y-transform[1]*light.x : light.y;
      const dx = (lx * Math.cos(angle) + ly * Math.sin(angle)) / width;
      const dy = (ly * Math.cos(angle) - lx * Math.sin(angle)) / height;
      const span = Math.hypot(dx, dy);
      if (span > 0) {
        const x = 0.32 * dx / span, y = 0.32 * dy / span;
        const sheen = ctx.createRadialGradient(x, y, 0, x, y, 0.52);
        sheen.addColorStop(0, 'rgba(' + paint.highlight + ',0.38)');
        sheen.addColorStop(0.45, 'rgba(' + paint.highlight + ',0.22)');
        sheen.addColorStop(1, 'rgba(' + paint.highlight + ',0)');
        ctx.globalAlpha *= Math.min(1, light.strength);
        ctx.fillStyle = sheen;
        ctx.fillRect(x - 0.52, y - 0.52, 1.04, 1.04);
      }
    }
    ctx.restore();
  }

  const lipColors = { classic: '#d02443', pierrot: '#512f42', harlequin: '#a51f4c',
    rodeo: '#a93527', bubblegum: '#de4685', sunburst: '#cb4925',
    moonbeam: '#844266', peppermint: '#c82848', lucky: '#a83858' };

  function paintMouth(ctx, mouth, style, turn, size) {
    ctx.save();
    ctx.translate(mouth.x, mouth.y);
    if (size !== 1) ctx.scale(size, size);
    const color = lipColors[style] || lipColors.classic;
    if (style === 'pierrot' || style === 'harlequin' || style === 'moonbeam') {
      if (style === 'harlequin') ctx.scale(1.12, 1.05);
      pigment(ctx, lipPath(lips.budUpper, turn), color);
      pigment(ctx, lipPath(lips.budLower, turn), color);
    } else {
      if (style === 'rodeo') ctx.scale(0.88, 0.84);
      if (style === 'bubblegum') ctx.scale(0.86, 1.05);
      if (style === 'sunburst') ctx.scale(1.07, 0.94);
      pigment(ctx, lipPath(lips.upperSmile, turn), color);
      pigment(ctx, lipPath(lips.lowerSmile, turn), color);
      if (style === 'sunburst') {
        dab(ctx, projectLipX(-0.567, turn), -0.161, 0.043, '#e88a24');
        dab(ctx, projectLipX(0.567, turn), -0.161, 0.043, '#e88a24');
      }
    }
    ctx.restore();
  }

  // Ordered connections from the MediaPipe Face Landmarker definition.
  const eyeContours = [
    [[33,246,161,160,159,158,157,173,133], [33,7,163,144,145,153,154,155,133]],
    [[263,466,388,387,386,385,384,398,362], [263,249,390,373,374,380,381,382,362]]
  ];
  const lipContours = [
    [61,185,40,39,37,0,267,269,270,409,291], [61,146,91,181,84,17,314,405,321,375,291],
    [78,191,80,81,82,13,312,311,310,415,308], [78,95,88,178,87,14,317,402,318,324,308]
  ];
  const faceOval = [10,338,297,332,284,251,389,356,454,323,361,288,397,365,379,378,400,
    377,152,148,176,149,150,136,172,58,132,93,234,127,162,21,54,103,67,109];
  // Brow, temple, upper cheek and nasal bridge around each eye in the mesh.
  const orbitalLandmarks = [
    [139,34,127,234,93,123,116,117,118,119,120,121,126,245,196,197,6,168,9,8,151,108,69,104,68,71],
    [368,264,356,454,323,352,345,346,347,348,349,350,355,465,419,197,6,168,9,8,151,337,299,333,298,301]
  ];
  // Stay on the inner cheek below the lid, away from the temple and hairline.
  const underEyeLandmarks = [[118,119,120,121,126,245], [347,348,349,350,355,465]];

  function trace(path, points, close = true) {
    path.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) path.lineTo(points[i].x, points[i].y);
    if (close) path.closePath();
    return path;
  }
  // Join two corner-to-corner arcs into one ring, omitting the repeated ends.
  function ring(a, b) {
    return a.concat(b.slice(1, -1).reverse());
  }
  function convexHull(points) {
    points.sort((a,b)=>a.x-b.x || a.y-b.y);
    function halfHull(sequence) {
      const hull=[];
      for (const p of sequence) {
        while (hull.length>=2) {
          const a=hull[hull.length-2], b=hull[hull.length-1];
          if ((b.x-a.x)*(p.y-a.y)-(b.y-a.y)*(p.x-a.x)>0) break;
          hull.pop();
        }
        hull.push(p);
      }
      hull.pop();
      return hull;
    }
    return halfHull(points).concat(halfHull(points.reverse()));
  }
  function clipProfileEye(ctx,mesh,eye) {
    // In profile the projected jaw oval can fold across the entire near eye.
    // Delimit that visible surface using its surrounding measurements instead.
    const hull=convexHull(orbitalLandmarks[mesh.nearMeshSide].map(i=>mesh.points[i]));
    if (hull.length<3) {ctx.clip(mesh.skin,'evenodd');return;}
    ctx.clip(trace(new Path2D(),hull));
    const aperture=new Path2D();
    const xs=hull.map(p=>p.x), ys=hull.map(p=>p.y);
    aperture.rect(Math.min(...xs)-1,Math.min(...ys)-1,Math.max(...xs)-Math.min(...xs)+2,Math.max(...ys)-Math.min(...ys)+2);
    trace(aperture,ring(eye.upper,eye.lower));
    ctx.clip(aperture,'evenodd');
  }
  function protectMouthOpening(ctx, center, mesh, profile, ink) {
    // Traced ink winds clockwise around pigment and counterclockwise around
    // holes (teeth, a straw, or other unpainted pixels inside the shape).
    const holes = ink?.filter(points=>points.reduce((area,p,i)=>{
      const q=points[(i+1)%points.length];
      return area+p.x*q.y-p.y*q.x;
    },0)<0);
    if (profile && mesh) excludeRegion(ctx,center,ring(mesh.lip[2],mesh.lip[3]));
    for (const hole of holes || []) {
      excludeRegion(ctx,center,hole.map(p=>({x:center.x+p.x,y:center.y+p.y})));
    }
  }
  function excludeRegion(ctx, center, points) {
    const opening = new Path2D();
    opening.rect(center.x-16,center.y-16,32,32);
    trace(opening,points);
    ctx.clip(opening,'evenodd');
  }

  function blueFaceCover(anchors, readPixel) {
    const {leftEye,rightEye,mouth,nose} = anchors;
    const dx = rightEye.x-leftEye.x, dy = rightEye.y-leftEye.y;
    const span = Math.hypot(dx,dy);
    if (span<22) return null;
    const at = (origin,u,v) => ({x:origin.x+u*dx-v*dy, y:origin.y+u*dy+v*dx});
    function blue(pixel, edge = false) {
      if (!pixel) return false;
      const [r,g,b] = pixel;
      return b-r>(edge ? 15 : 25) && g-r>(edge ? 9 : 15) && b>=g-4;
    }
    function count(origin, rows, reach, edge = false) {
      let total = 0;
      for (const v of rows) for (let u=-reach; u<=reach; u++) {
        const {x,y} = at(origin,u*.07,v);
        if (blue(readPixel(x,y),edge)) total++;
      }
      return total;
    }
    // A wide band well below the lips distinguishes fabric from lipstick.
    // Read tint above the actual eye line, clear of a tall surgical mask.
    const eyeCenter={x:(leftEye.x+rightEye.x)/2,y:(leftEye.y+rightEye.y)/2};
    const lipRows=[-.09,0,.09], lipBlue=count(mouth,lipRows,5);
    if (lipBlue<14 || (lipBlue<23 && count(mouth,lipRows,5,true)<25) || count(mouth,[.16,.22,.29],5)<25 ||
        count(eyeCenter,[-.42,-.32,-.22],5)>14) return null;
    const coveredNose = count(nose,[-.05,0,.05],2,true)>=12;
    const noseHeight = ((nose.y-mouth.y)*dx-(nose.x-mouth.x)*dy)/(span*span);
    const step = .03, columns = 34;
    const rimDepth = new Uint8Array(2*columns+1).fill(6);
    const left = [], right = [];
    // Trace the color boundary only after the broad-band check. Short gaps
    // can be fabric creases. A pale rim must be immediately above the blue.
    for (let v=.65; v>=Math.max(-1,noseHeight-.42); v-=step) {
      const positions = [];
      for (let column=-columns; column<=columns; column++) {
        const {x,y} = at(mouth,column*step,v);
        const pixel = readPixel(x,y), i=column+columns;
        if (blue(pixel,true)) rimDepth[i]=0;
        else if (pixel && rimDepth[i]<5 && pixel[2]>145 && pixel[1]>=pixel[0]-7 && pixel[2]>=pixel[0]-12) rimDepth[i]++;
        else rimDepth[i]=6;
        if (rimDepth[i]<6) positions.push(column);
      }
      const middle = positions.findIndex(column=>column>=-3);
      if (middle<0 || positions[middle]>3) continue;
      let first=middle, last=middle;
      while (first>0 && positions[first]-positions[first-1]<=3) first--;
      while (last<positions.length-1 && positions[last+1]-positions[last]<=3) last++;
      if (positions[last]-positions[first]<4) continue;
      left.push(at(mouth,(positions[first]-.5)*step,v));
      right.push(at(mouth,(positions[last]+.5)*step,v));
    }
    return left.length>2 ? {outline:left.concat(right.reverse()),coveredNose} : null;
  }

  function bounded(value, low, high) { return Math.max(low, Math.min(high, value)); }

  function geometry(face, warped, toFace, anchors, eyeVisibility) {
    if (!warped) return null;
    const points = warped.map(toFace);
    const coords = indices => indices.map(i => points[i]);
    const outline = coords(faceOval);
    const skin = trace(new Path2D(), outline);
    const eyes = eyeContours.map(([top, bottom], i) => {
      const index = face.swapped ? 1-i : i;
      const upper = coords(top), lower = coords(bottom);
      if (eyeVisibility[index]) trace(skin, ring(upper, lower));
      const a = upper[0], b = upper[upper.length - 1];
      const dx = b.x - a.x, dy = b.y - a.y;
      const span = Math.hypot(dx, dy);
      const width = fittedEyeWidth(span);
      const angle = Math.atan2(dx < 0 ? -dy : dy, Math.abs(dx));
      const eyeY = toFace(index ? anchors.rightEye : anchors.leftEye).y;
      const lidOffset = bounded(upper[4].y-eyeY + 0.09, -0.11, 0.09);
      return { upper, lower, span, width, angle, lidOffset };
    });
    const lip = lipContours.map(coords);
    // Exclude the real mouth opening from every pigment layer (including white base).
    trace(skin, ring(lip[2], lip[3]));
    const cheek = (i,j) => ({ x: points[i].x * 0.6 + points[j].x * 0.4, y: points[i].y * 0.6 + points[j].y * 0.4 });
    const cheeks = [cheek(50,205), cheek(280,425)];
    // Compare projected and three-dimensional lengths along the face surface.
    // The local cheek and nose ellipses consequently flatten on a turned face.
    function projection(a, b) {
      const dx = points[a].x - points[b].x, dy = points[a].y - points[b].y;
      const span = Math.hypot(dx, dy);
      return span / Math.max(0.0001, Math.hypot(span, points[a].z - points[b].z));
    }
    cheeks[0].width = bounded(projection(50, 101) / 0.84, 0.56, 1.10);
    cheeks[1].width = bounded(projection(280, 330) / 0.84, 0.56, 1.10);
    const left = points[98], right = points[327];
    const angle = Math.atan2(right.y-left.y, right.x-left.x);
    const nose = {
      angle: angle > Math.PI/2 ? angle-Math.PI : angle < -Math.PI/2 ? angle+Math.PI : angle,
      width: bounded(projection(98,327), 0.62, 1),
      height: bounded(projection(168,2), 0.75, 1)
    };
    if (face.swapped) { eyes.reverse(); cheeks.reverse(); }
    const near = eyeVisibility[0] >= eyeVisibility[1] ? 0 : 1;
    const nearMeshSide = face.swapped ? 1-near : near;
    return { skin, outline, eyes, lip, cheeks, nose, points, nearMeshSide };
  }

  function paintLash(ctx, eye, style, size) {
    // A thin tapered ribbon follows this eyelid even when it is half-closed.
    const colors = { classic: '#096e83', pierrot: '#352432', harlequin: '#532943',
      bubblegum: '#965585', sunburst: '#cb6625', rodeo: '#963927',
      moonbeam: '#393063', peppermint: '#af2945', lucky: '#246a49' };
    const upper = eye.upper;
    const lift = 0.022 * bounded(size, 0.55, 1.6);
    const outside = upper.map((p,i) => ({
      x: p.x, y: p.y - lift * Math.sin(Math.PI * i / (upper.length - 1))
    }));
    pigment(ctx, trace(new Path2D(), ring(outside, upper)), colors[style] || colors.classic);
  }

  // The measured lip arcs are sparse. Round the pigment between landmarks
  // and keep both mouth corners fixed where the upper and lower lip meet.
  function lipArc(path, points) {
    for (let i = 1; i < points.length - 1; i++) {
      const p = points[i], next = points[i + 1];
      const end = i === points.length - 2 ? next : { x: (p.x + next.x) / 2, y: (p.y + next.y) / 2 };
      path.quadraticCurveTo(p.x, p.y, end.x, end.y);
    }
  }

  function paintUpperLip(ctx, lip, style, size) {
    const [outerTop,,innerTop] = lip;
    const middle = i => ({x:(outerTop[i].x+innerTop[i].x)/2, y:(outerTop[i].y+innerTop[i].y)/2});
    const center = middle(5);
    const resize = p => ({x:center.x+(p.x-center.x)*size, y:center.y+(p.y-center.y)*size});
    // Taper before the corners, where the projected upper edge can fold down the sides of the opening.
    const first = resize(middle(1)), last = resize(middle(outerTop.length-2));
    const upper = [first,...outerTop.slice(2,-2).map(resize),last];
    const inner = [last,...innerTop.slice(2,-2).map(resize).reverse(),first];
    const path = new Path2D();
    path.moveTo(first.x,first.y);
    lipArc(path,upper);
    lipArc(path,inner);
    path.closePath();
    pigment(ctx,path,lipColors[style] || lipColors.classic);
  }

  function paintMeshMouth(ctx, mouth, style, size, lip) {
    const [outerTop, outerBottom, innerTop, innerBottom] = lip;
    const bud = style === 'pierrot' || style === 'harlequin' || style === 'moonbeam';
    const color = lipColors[style] || lipColors.classic;
    const width = size * (bud ? (style === 'pierrot' ? 0.61 : 0.74) : style === 'rodeo' ? 0.98 : 1.08);
    const height = size * (bud ? 1.50 : style === 'bubblegum' ? 1.36 : 1.20);
    const project = p => ({ x: mouth.x + (p.x - mouth.x) * width, y: mouth.y + (p.y - mouth.y) * height });
    const top = outerTop.map(project), bottom = outerBottom.map(project);
    const mouthShape = new Path2D();
    const first = top[0], last = top[top.length - 1];
    const length = Math.hypot(last.x - first.x, last.y - first.y);
    if (length < 0.001) return;
    if (bud) {
      mouthShape.moveTo(first.x, first.y);
      lipArc(mouthShape, top);
      lipArc(mouthShape, bottom.slice().reverse());
    } else {
      // Trace the extensions as part of the lip outline. Separate, mirrored
      // subpaths can cancel the overlapping pigment at one corner.
      const tx = (last.x - first.x) / length, ty = (last.y - first.y) / length;
      const lowerSide = Math.sign(tx*(bottom[5].y-top[5].y) - ty*(bottom[5].x-top[5].x)) || 1;
      const nx = -ty*lowerSide, ny = tx*lowerSide;
      const reach = length * (style === 'rodeo' ? 0.17 : 0.245);
      function corner(point, side, end) {
        const lift = ((mouth.x - point.x)*nx + (mouth.y - point.y)*ny) / (length / 2);
        const rise = reach * bounded(0.48 + lift, 0.20, 1.1);
        const tipX = point.x + side*tx*reach - nx*rise;
        const tipY = point.y + side*ty*reach - ny*rise;
        const upperX = point.x + side*tx*reach*0.4, upperY = point.y + side*ty*reach*0.4;
        const lowerX = upperX + nx*0.068*size, lowerY = upperY + ny*0.068*size;
        mouthShape.quadraticCurveTo(side > 0 ? upperX : lowerX, side > 0 ? upperY : lowerY, tipX, tipY);
        mouthShape.quadraticCurveTo(side > 0 ? lowerX : upperX, side > 0 ? lowerY : upperY, end.x, end.y);
      }
      const upper = top.slice(1, -1), lower = bottom.slice(1, -1).reverse();
      mouthShape.moveTo(upper[0].x, upper[0].y);
      lipArc(mouthShape, upper);
      corner(last, 1, lower[0]);
      lipArc(mouthShape, lower);
      corner(first, -1, upper[0]);
    }
    mouthShape.closePath();
    pigment(ctx, mouthShape, color);

    // The real opening already supplies contrast once the lips separate.
    const outerEnd = outerTop[outerTop.length - 1];
    const mouthWidth = Math.hypot(outerEnd.x - outerTop[0].x, outerEnd.y - outerTop[0].y);
    const opening = Math.hypot(innerTop[5].x - innerBottom[5].x, innerTop[5].y - innerBottom[5].y);
    const creaseStrength = bounded(1 - opening / Math.max(0.001, mouthWidth * 0.10), 0, 1);
    if (!creaseStrength) return;
    ctx.save();
    ctx.clip(mouthShape);
    ctx.strokeStyle = bud ? '#3f2537' : '#8c2c40';
    ctx.lineWidth = 0.012;
    ctx.lineCap = 'round';
    ctx.globalAlpha *= 0.66 * creaseStrength;
    const crease = new Path2D();
    crease.moveTo(innerTop[0].x, innerTop[0].y);
    lipArc(crease, innerTop);
    ctx.stroke(crease);
    ctx.restore();
  }

  // The face oval follows the outer jaw and temples. In profile the nose and
  // lips project outside that oval. Clip these features to their own measured
  // surfaces so the paint reaches the visible silhouette.
  const noseRidge = [168,6,197,195,5,4,1,19,94,2];
  const noseWings = [[97,98,64,48,49], [326,327,294,278,279]];

  function paintProfileNose(ctx, mesh, nose, style, size, light, transform, nearSide=mesh.nearMeshSide) {
    const wing = noseWings[nearSide];
    const patch = noseRidge.concat(wing).map(i => mesh.points[i]);
    const side = mesh.points[wing[1]];
    const center = {x:0.90*nose.x+0.10*side.x, y:0.90*nose.y+0.10*side.y};
    ctx.save();
    ctx.clip(trace(new Path2D(),patch));
    paintNose(ctx,center,style,size,mesh.nose,light,transform);
    ctx.restore();
  }

  function outsideOutline(outline, point) {
    let inside = false;
    for (let i=0,j=outline.length-1; i<outline.length; j=i++) {
      const a=outline[i], b=outline[j];
      if ((a.y>point.y)!==(b.y>point.y) &&
          point.x < a.x+(b.x-a.x)*(point.y-a.y)/(b.y-a.y)) inside=!inside;
    }
    return !inside;
  }

  function clipFeatureSurface(ctx, mesh, outline, center, eyeVisibility) {
    // Union the two measured surfaces with matching winding, then preserve
    // the photographed apertures independently of their overlap.
    const area = points => points.reduce((sum,p,i)=>{
      const q=points[(i+1)%points.length];
      return sum+p.x*q.y-p.y*q.x;
    },0);
    const surface = trace(new Path2D(),mesh.outline);
    trace(surface,area(outline)*area(mesh.outline)<0 ? outline.slice().reverse() : outline);
    ctx.clip(surface);
    excludeRegion(ctx,center,ring(mesh.lip[2],mesh.lip[3]));
    mesh.eyes.forEach((eye,i)=>{
      if (eyeVisibility[i]) excludeRegion(ctx,center,ring(eye.upper,eye.lower));
    });
  }

  function paintProfileLips(ctx, mesh, style, size) {
    const [top,bottom,upperSeam,lowerSeam] = mesh.lip;
    const color = lipColors[style] || lipColors.classic;
    const bud = style === 'pierrot' || style === 'harlequin' || style === 'moonbeam';
    function nearArc(row) {
      const half = mesh.nearMeshSide ? row.slice(4).reverse() : row.slice(0,7);
      // Bud looks use just the foremost part of the lip.
      return bud ? half.slice(3) : half;
    }
    for (const [outer,inner] of [[top,upperSeam],[bottom,lowerSeam]]) {
      const seam = nearArc(inner);
      // Vary the pigment thickness against the photographed inner edge so
      // changes in lip size do not fill an open mouth.
      const edge = nearArc(outer).map((p,i) => ({
        x:seam[i].x+(p.x-seam[i].x)*size, y:seam[i].y+(p.y-seam[i].y)*size
      }));
      const shape = new Path2D();
      shape.moveTo(edge[0].x,edge[0].y);
      lipArc(shape,edge);
      shape.lineTo(seam[seam.length-1].x,seam[seam.length-1].y);
      lipArc(shape,seam.reverse());
      shape.closePath();
      pigment(ctx,shape,color);
    }
  }

  // Transport a cheek measured in the original image through a point edit,
  // paint rotation, or a short stretch of patch-tracked animation frames.
  function profileCheekPosition(point, guide, edited) {
    if (!point || !guide) return null;
    const x = guide.rightEye.x-guide.leftEye.x, y = guide.rightEye.y-guide.leftEye.y;
    const length2 = x*x+y*y;
    if (length2 < 1) return null;
    const dx = point.x-guide.leftEye.x, dy = point.y-guide.leftEye.y;
    const u = (dx*x+dy*y)/length2, v = (dy*x-dx*y)/length2;
    const ux = edited.rightEye.x-edited.leftEye.x, uy = edited.rightEye.y-edited.leftEye.y;
    return {x:edited.leftEye.x+u*ux-v*uy, y:edited.leftEye.y+u*uy+v*ux};
  }

  function draw(ctx, anchors, style = 'classic', intensity = 1, sizes = {}, face = null, source = null, overlayOnly = false) {
    if (!anchors || !Number.isFinite(intensity) || intensity <= 0) return;
    const { leftEye, rightEye, nose, mouth } = anchors;
    if (![leftEye, rightEye, nose, mouth].every(p => p && Number.isFinite(p.x) && Number.isFinite(p.y))) return;
    const profile = sizes?.profile ?? face?.profile ?? false;
    const visibility = name => bounded(sizes?.[name+'Opacity'] ?? face?.[name+'Opacity'] ?? (profile ? 0 : 1), 0, 1);
    // Keep measured visibility for the geometry. Hiding paint on the near eye
    // must not use the far eyelid to rotate the smile or project the nose.
    const eyes = [visibility('leftEye'), visibility('rightEye')];
    const hidden = sizes?.hiddenFeatures || {};
    const paintedEyes = [hidden.leftEye ? 0 : eyes[0], hidden.rightEye ? 0 : eyes[1]];
    const measuredNose = visibility('nose');
    const noseOpacity = hidden.nose ? 0 : measuredNose;
    const mouthOpacity = hidden.mouth ? 0 : visibility('mouth');
    if (!paintedEyes[0] && !paintedEyes[1] && !noseOpacity && !mouthOpacity) return;
    // A neutral frontal mesh would place its skin outline and eye sockets on
    // the background of a profile. Only use geometry measured on this face.
    const inkLips = sizes?.inkLips ?? face?.inkLips;
    const inkEyes = sizes?.inkEyes ?? face?.inkEyes;
    const warped = face?.mesh && (!(profile || inkLips) || !face.inferred) && window.ClownMesh?.warp(face, anchors);
    let dx = rightEye.x-leftEye.x, dy = rightEye.y-leftEye.y;
    let axisLength = Math.hypot(dx,dy);
    const profileSpan = sizes?.profileSpan ?? face?.profileSpan;
    const distance = profile && profileSpan > 0 ? profileSpan : axisLength;
    if (distance < 0.001) return;
    if (profile && warped) {
      // The eye centers nearly overlap edge-on. Use the visible lid for roll
      // and the forehead-to-chin direction to tell up from down.
      const index = eyes[0] > eyes[1] ? 0 : 1;
      const lid = eyeContours[face.swapped ? 1-index : index][0];
      const a = warped[lid[0]], b = warped[lid[lid.length-1]];
      const lx = b.x-a.x, ly = b.y-a.y, length = Math.hypot(lx,ly);
      if (length > 1) {
        const sign = lx*(warped[152].y-warped[10].y) >= ly*(warped[152].x-warped[10].x) ? 1 : -1;
        dx = sign*lx; dy = sign*ly; axisLength = length;
      }
    }
    if (axisLength < 0.001) return;
    const center = { x: (leftEye.x + rightEye.x) / 2, y: (leftEye.y + rightEye.y) / 2 };
    const cos = dx / axisLength, sin = dy / axisLength;
    dx = distance*cos; dy = distance*sin;
    function toFace(point) {
      const x = point.x - center.x;
      const y = point.y - center.y;
      return { x: (x * cos + y * sin) / distance, y: (y * cos - x * sin) / distance,
        z: (point.z || 0) / distance };
    }
    const localNose = toFace(nose);
    const localMouth = toFace(mouth);
    const localEyes = [toFace(leftEye),toFace(rightEye)];
    const turn = faceTurn(localNose, localMouth);
    const mesh = geometry(face, warped, toFace, anchors, eyes);
    let cheekGeometry = mesh;
    if (profile && !mesh) {
      const measured = profileCheekPosition(sizes?.profileCheek ?? face?.profileCheek, face?.anchors, anchors);
      if (measured) {
        const near = toFace(measured);
        cheekGeometry = {cheeks:eyes[0] > eyes[1] ? [near, null] : [null, near]};
      }
    }
    const paintArea = profile ? {...anchors, leftEye:{x:center.x-dx/2,y:center.y-dy/2},
      rightEye:{x:center.x+dx/2,y:center.y+dy/2}} : anchors;
    const edits = sizes?.featureTransforms;
    const eyeMatrices = edits && localEyes.map((p,i)=>featureMatrix(edits[i ? 'rightEye' : 'leftEye'],p));
    const noseMatrix = featureMatrix(edits?.nose,localNose);
    const mouthMatrix = featureMatrix(edits?.mouth,localMouth);
    const extra = [];
    // Reserve the transformed footprint in the material crop, including a large
    // sparse stamp that may extend past the opposite side of a near-profile face.
    function reserve(matrix, p, width, height) {
      const x = Math.abs(matrix[0])*width + Math.abs(matrix[2])*height;
      const y = Math.abs(matrix[1])*width + Math.abs(matrix[3])*height;
      extra.push({x:p.x-x,y:p.y-y},{x:p.x+x,y:p.y+y});
    }
    eyeMatrices?.forEach((mat,i)=>{
      if (!mat || !paintedEyes[i]) return;
      const size = sizeFactor(i ? sizes.rightEye : sizes.leftEye);
      reserve(mat,localEyes[i],size*.66,size*.89);
    });
    if (noseMatrix && noseOpacity) {
      const size = sizeFactor(sizes.nose);
      reserve(noseMatrix,localNose,.30*size,.25*size);
    }
    if (mouthMatrix && mouthOpacity) {
      let x=.73, y=.25;
      if (inkLips) {
        for (const ring of inkLips) for (const p of ring) {
          x=Math.max(x,Math.abs(p.x)); y=Math.max(y,Math.abs(p.y));
        }
      } else if (mesh) {
        for (const arc of mesh.lip) for (const p of arc) {
          const reach=Math.hypot(p.x-localMouth.x,p.y-localMouth.y)*1.8;
          x=Math.max(x,reach); y=Math.max(y,reach);
        }
      }
      const size = sizeFactor(sizes.mouth);
      reserve(mouthMatrix,localMouth,x*size,y*size);
    }
    window.ClownMaterial.apply(ctx, paintArea, (layer, light, readPixel) => {
      let tongue, originalLip;
      if (readPixel && mesh && !face.inferred && !inkLips) {
        // Fit edits move the pigment, while the protected opening stays on the image.
        originalLip = warped === face.mesh ? mesh.lip : lipContours.map(arc=>arc.map(i=>toFace(face.mesh[i])));
        const toImage = p => ({x:center.x+dx*p.x-dy*p.y, y:center.y+dy*p.x+dx*p.y});
        tongue = window.ClownTongueMask.detect(source,originalLip,toImage,readPixel,face.jawOpen);
      }
      layer.save();
      layer.translate(center.x, center.y);
      layer.transform(dx, dy, -dy, dx, 0, 0);
      layer.globalAlpha *= Math.min(intensity, 1);
      if (face?.mouthOccluder) excludeRegion(layer,localMouth,face.mouthOccluder.map(toFace));
      let cloth;
      if (readPixel && mesh && face.anchors && !face.inferred && !profile && !inkLips && !inkEyes?.some(Boolean)) {
        const brim = window.ClownForeheadMask.detect(face.anchors,readPixel);
        if (brim) excludeRegion(layer,localEyes[0],brim.map(toFace));
        if (!sizes.sequence) {
          const lenses = window.ClownLensMask.detect(face.anchors,readPixel);
          for (const lens of lenses) excludeRegion(layer,localEyes[0],lens.map(toFace));
          cloth = blueFaceCover(face.anchors,readPixel);
          if (cloth) excludeRegion(layer,localMouth,cloth.outline.map(toFace));
        }
      }
      if (tongue) {
        excludeRegion(layer,localMouth,tongue);
        if (originalLip !== mesh.lip || profile) excludeRegion(layer,localMouth,ring(originalLip[2],originalLip[3]));
      }
      const drawnFeatures = inkLips || inkEyes?.some(Boolean);
      const measuredSkin = mesh && !face.inferred;
      // On a turned face the oval can split an otherwise visible lower lid.
      const foldedEyes = measuredSkin && !profile && !drawnFeatures ? mesh.eyes.map((eye,i)=>
        eyes[i] && eye.span>=.16 && eye.lower.slice(2,-2).filter(point=>outsideOutline(mesh.outline,point)).length>=3) : [];
      layer.save();
      if (mesh) layer.clip(mesh.skin,'evenodd');
      foldedEyes.forEach((folded,i)=>{
        if (folded) excludeRegion(layer,localEyes[i],ring(mesh.eyes[i].upper,mesh.eyes[i].lower));
      });
      if (!profile && !drawnFeatures) layer.globalAlpha *= measuredNose;
      // Avoid spreading a full-face wash into the background of a partial fit.
      // Automatic masks remove the covered pixels after the wash. Keep
      // the rest of the complexion identical, even for a covered tip.
      const manualHide = key => hidden[key] && !face?.occlusion?.hidden[key];
      if (measuredNose && !manualHide('nose') && !profile && !drawnFeatures &&
          (measuredSkin || !(manualHide('leftEye') || manualHide('rightEye')))) {
        const base = style === 'pierrot' ? 'rgba(255,248,231,.55)' : 'rgba(255,247,228,.12)';
        wash(layer, localNose.x*0.55, localMouth.y*0.29, 0.97, Math.max(0.95, localMouth.y+0.50),
          [[0, base], [0.55, base], [1, 'rgba(255,248,231,0)']]);
      }
      if (!hidden.cheeks && style !== 'pierrot' && (!profile || cheekGeometry)) {
        cheeks(layer, localNose, localMouth, style, turn, sizeFactor(sizes?.cheeks), cheekGeometry, paintedEyes);
      }
      layer.restore();
      for (const [i,side] of [-1,1].entries()) {
        if (!paintedEyes[i]) continue;
        const size = sizeFactor(i ? sizes?.rightEye : sizes?.leftEye);
        const eye = mesh?.eyes[i];
        const p = localEyes[i];
        layer.save();
        layer.globalAlpha *= paintedEyes[i];
        if (mesh) {
          if (profile && i===(eyes[0]>=eyes[1] ? 0 : 1)) clipProfileEye(layer,mesh,eye);
          else {
            // Extend only this eye's stencil onto the measured under-eye skin.
            const underEye = foldedEyes[i] && convexHull(eye.lower.slice(2).concat(
              underEyeLandmarks[face.swapped ? 1-i : i].map(index=>mesh.points[index])));
            if (underEye?.length>=3) clipFeatureSurface(layer,mesh,underEye,p,eyes);
            else layer.clip(mesh.skin,'evenodd');
          }
        }
        if (inkEyes?.[i]) {
          const pupil = inkEyes[i], stencil = new Path2D();
          stencil.rect(-5, -5, 10, 10);
          stencil.ellipse(p.x, p.y, pupil.rx, pupil.ry, -Math.atan2(sin,cos), 0, Math.PI*2);
          layer.clip(stencil, 'evenodd');
        }
        if (eyeMatrices?.[i]) layer.transform(...eyeMatrices[i]);
        paintEye(layer, p, side, style, turn, size, eye, sizes?.croppedEyeReach ?? face?.croppedEyeReach);
        if (eye) paintLash(layer, eye, style, size);
        layer.restore();
      }
      if (mouthOpacity > 0 && !cloth) {
        layer.save();
        if (mesh && !profile) {
          // A visible lip can extend beyond the face oval on a three-quarter fit.
          const lips = measuredSkin && !drawnFeatures && ring(mesh.lip[0],mesh.lip[1]);
          if (lips && lips.some(p=>outsideOutline(mesh.outline,p))) clipFeatureSurface(layer,mesh,lips,localMouth,eyes);
          else layer.clip(mesh.skin,'evenodd');
        }
        layer.globalAlpha *= mouthOpacity;
        if (mouthMatrix) {
          protectMouthOpening(layer,localMouth,mesh,profile,inkLips);
          layer.transform(...mouthMatrix);
        }
        if (inkLips) {
          const path = new Path2D(), size = sizeFactor(sizes?.mouth);
          for (const ring of inkLips) trace(path, ring);
          layer.translate(localMouth.x, localMouth.y);
          layer.scale(size, size);
          pigment(layer, path, lipColors[style] || lipColors.classic);
        } else if (tongue) paintUpperLip(layer,mesh.lip,style,sizeFactor(sizes?.mouth));
        else if (profile && mesh) paintProfileLips(layer, mesh, style, sizeFactor(sizes?.mouth));
        else if (mesh) paintMeshMouth(layer, localMouth, style, sizeFactor(sizes?.mouth), mesh.lip);
        else if (face?.fromProfilePoints) {
          // Only one half of the smile is visible in the side projection.
          layer.translate(localMouth.x,localMouth.y);
          layer.scale(.47,.78);
          paintMouth(layer,{x:0,y:0},style,turn,sizeFactor(sizes?.mouth));
        } else paintMouth(layer, localMouth, style, turn, sizeFactor(sizes?.mouth));
        layer.restore();
      }
      if (noseOpacity > 0 && !cloth?.coveredNose) {
        layer.globalAlpha *= noseOpacity;
        // During a turn the measured tip may already lie beyond the projected
        // jaw even though the far eye has started to appear. Use the measured
        // nose silhouette for that feature alone.
        const silhouette = mesh && sizes.sequence && Math.abs(turn)>.48 &&
          outsideOutline(mesh.outline,{x:localNose.x+Math.sign(turn)*.045,y:localNose.y});
        if (mesh && (profile || silhouette)) {
          const near = profile ? mesh.nearMeshSide : Number((turn<0)!==Boolean(face.swapped));
          paintProfileNose(layer, mesh, localNose, style, sizeFactor(sizes?.nose), light,noseMatrix,near);
        } else if (mesh && face.noseAligned) {
          // A photographed tip can project beyond the inferred cheek contour.
          paintNose(layer,localNose,style,sizeFactor(sizes?.nose),mesh.nose,light,noseMatrix);
        } else {
          // A projected jaw can cross the nose before the far eye disappears.
          // Where that happens, use the measured bridge and both visible wings.
          const noseSurface = measuredSkin && !drawnFeatures &&
            Math.hypot(mesh.points[1].x-localNose.x,mesh.points[1].y-localNose.y)<.16 &&
            outsideOutline(mesh.outline,mesh.points[1]) &&
            convexHull(noseRidge.concat(...noseWings).map(i=>mesh.points[i]));
          if (noseSurface?.length>=3) {
            const bridge=mesh.points[5], base=mesh.points[2];
            const tip={x:(localNose.x+bridge.x+base.x)/3,y:(localNose.y+bridge.y+base.y)/3};
            layer.clip(trace(new Path2D(),noseSurface));
            paintNose(layer,tip,style,sizeFactor(sizes?.nose),{...mesh.nose,height:.85*mesh.nose.height},light,noseMatrix);
          } else {
            if (mesh) layer.clip(mesh.skin,'evenodd');
            paintNose(layer,localNose,style,sizeFactor(sizes?.nose),mesh?.nose,light,noseMatrix);
          }
        }
      }
      layer.restore();
      // Remove the paint on foreground surfaces, including the base wash.
      // Work only on this wearer's pigment layer, beneath any other wearer.
      if (face?.occlusion && !sizes.sequence) {
        face.occlusion.erase(layer,hidden,anchors);
      }
    }, source, overlayOnly, extra);
  }

  window.ClownPaint = {
    draw,
    lipIndices: [...new Set(lipContours.flat())],
    noseTipIndices: noseRidge.slice(noseRidge.indexOf(5)).concat(...noseWings),
  };
})();
