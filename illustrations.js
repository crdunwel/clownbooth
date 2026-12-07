(() => {
  "use strict";

  const ink = "#302722";
  const paper = "#fff2d7";
  const red = "#d74932";
  const teal = "#468788";
  const gold = "#e5ae4a";

  function paint(canvas, viewWidth, viewHeight, draw) {
    const ctx = canvas.getContext("2d");
    const scale = Math.min(canvas.width / viewWidth, canvas.height / viewHeight);
    ctx.save();
    ctx.translate((canvas.width - viewWidth * scale) / 2, (canvas.height - viewHeight * scale) / 2);
    ctx.scale(scale, scale);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    function shape(path, fill, outline = ink, weight = 2.1) {
      const pen = new Path2D(path);
      if (fill) {
        ctx.fillStyle = fill;
        ctx.fill(pen);
      }
      if (outline) {
        ctx.strokeStyle = outline;
        ctx.lineWidth = weight;
        ctx.stroke(pen);
      }
    }

    function dot(x, y, rx, ry, fill, outline = "", tilt = 0) {
      ctx.beginPath();
      ctx.ellipse(x, y, rx, ry, tilt, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();
      if (outline) {
        ctx.lineWidth = 1.8;
        ctx.strokeStyle = outline;
        ctx.stroke();
      }
    }

    draw(shape, dot);
    ctx.restore();
  }

  function classic(shape, dot) {
    // A low, lopsided derby sits between two unruly tufts.
    shape("M46 78 Q53 87 60 86 Q70 84 76 77 L77 92 Q68 95 60 91 Q52 95 42 91 Z", teal);
    shape("M57 88 Q50 80 40 82 Q35 85 34 92 Q44 96 56 91 M63 88 Q71 81 82 81 Q86 84 85 92 Q75 95 64 91 Z", red);
    dot(60, 89, 5, 4.2, gold, ink);
    shape("M35 37 C28 29 19 34 20 42 C11 38 6 48 13 55 C5 61 12 72 22 68 Q23 77 36 70 L43 55 Z", red);
    shape("M83 37 C91 29 102 32 101 40 C110 36 116 47 109 54 C119 61 109 73 100 67 Q96 76 84 70 L77 51 Z", red);
    shape("M15 50 Q20 46 24 51 M19 62 Q20 58 24 59 M98 46 Q101 41 105 45 M102 61 Q105 57 108 59", null, ink, 1.8);
    shape("M32 57 C24 51 22 58 26 65 Q29 71 35 67 M84 54 Q93 47 95 55 Q96 63 87 66", paper);
    shape("M30 48 C31 30 48 25 63 25 C82 25 90 40 90 54 C90 72 74 84 61 85 C45 85 30 71 30 48 Z", paper);
    shape("M39 51 Q45 47 49 39 Q55 47 52 52 Q49 50 46 51 L45 57 Z M67 47 Q69 44 70 37 Q76 41 81 46 L75 59 Q71 52 67 49 Z", teal, null);
    shape("M39 47 Q44 39 50 40 M66 40 Q73 34 80 40", null, ink, 2.4);
    dot(48.5, 50, 2.4, 3.1, ink);
    dot(72.5, 48.7, 2.4, 3.1, ink);
    dot(38.5, 60.5, 5.3, 3.5, "#e87c59", "", -.4);
    dot(81, 59, 5.1, 3.5, "#e87c59", "", .45);
    shape("M37 62 Q47 69 60 68 Q74 68 82 59 Q81 70 71 76 Q61 82 51 77 Q41 73 37 62 Z", ink);
    shape("M43 65 Q61 73 78 63 Q72 71 61 72 Q50 72 43 65 Z", paper, null);
    shape("M53 76 Q61 69 70 74 Q63 79 55 77 Z", red, null);
    dot(59.6, 56.7, 8.6, 6.8, red, ink, -.12);
    dot(56.5, 54.2, 2.3, 1.2, paper, "", -.3);
    shape("M43 23 L41 16 Q40 11 46 10 L62 6 Q69 5 70 10 L74 20 Z", teal);
    shape("M42 19 L72 12 L74 20 L43 26 Z", ink, null);
    shape("M32 28 C34 24 43 23 56 20 Q73 16 78 13 Q82 15 77 20 Q71 26 52 30 Q36 34 32 28 Z", teal);
  }

  function pierrot(shape, dot) {
    // The black skullcap, one tear, and folded ruff give Pierrot its profile.
    shape("M39 72 Q46 70 58 75 Q65 74 74 69 Q81 69 84 74 Q91 72 95 79 Q94 85 88 85 Q88 92 79 90 Q76 97 67 92 Q58 98 52 93 Q40 97 37 89 Q26 90 27 82 Q25 76 33 75 Z", paper);
    shape("M40 78 L38 85 M48 79 L46 89 M55 81 L54 90 M67 80 L70 89 M75 78 L80 85 M83 76 L88 80", null, ink, 1.45);
    shape("M49 70 Q60 78 69 69 L72 76 Q61 84 48 78 Z", ink);
    shape("M36 37 Q34 21 46 15 Q53 11 65 12 Q84 13 86 31 Q91 43 83 58 L34 55 Q29 43 36 37 Z", ink);
    shape("M38 45 Q29 40 31 49 Q32 56 38 56 M83 42 Q90 38 89 46 Q88 52 82 52", paper);
    shape("M37 34 Q47 27 53 28 Q67 26 76 24 Q85 28 84 41 Q83 59 71 72 Q64 81 55 77 Q41 69 37 55 Q33 44 37 34 Z", paper);
    shape("M33 37 Q39 27 50 27 Q69 29 79 22 Q70 14 55 16 Q39 16 33 29 Z", ink);
    shape("M44 40 Q49 34 53 34 M66 32 Q72 33 77 37", null, ink, 2.5);
    shape("M41 46 Q48 50 54 43 M64 41 Q71 45 77 39", null, ink, 2.2);
    shape("M47 48 Q48 55 51 58 Q52 62 48.5 63 Q44 63 44 59 Q44 56 47 48 Z", teal, ink, 1.15);
    shape("M59 45 Q58 50 56 54 Q58 57 61 54", null, ink, 1.4);
    shape("M54 66 Q56 62 59 63 Q61 60 64 63 L67 64 Q61 69 55 67 Z", red, ink, 1.3);
    shape("M55 17 Q66 14 74 20", null, "#8b8276", 1.2);
  }

  function rodeo(shape, dot) {
    // Tall pinched crown and a tied neckerchief, like a ranch poster.
    shape("M39 73 Q32 72 30 64 Q27 61 29 57 Q23 50 31 45 L85 42 Q99 44 93 53 Q98 60 90 64 Q91 70 85 74 Z", ink);
    shape("M43 78 L53 73 L76 73 L83 82 L61 96 L48 87 Z", red);
    shape("M78 78 Q86 75 93 77 L88 82 L94 85 Q85 88 77 83 Z", red);
    shape("M46 81 Q61 87 74 78 M58 89 L63 91", null, paper, 1.5);
    shape("M38 52 Q28 47 29 56 Q29 62 38 63 M83 46 Q93 40 94 48 Q93 56 86 58", paper);
    shape("M35 45 Q34 33 52 29 Q76 27 83 39 Q90 48 85 61 Q82 73 68 80 Q56 85 47 77 Q38 71 35 62 Q31 53 35 45 Z", paper);
    shape("M39 50 L43 49 L44 44 L47 48 L52 47 L49 52 L51 56 L46 55 L42 58 L42 53 Z M70 42 L74 42 L77 37 L78 42 L83 44 L78 46 L78 51 L74 48 L70 50 L71 46 Z", gold, ink, .95);
    dot(46, 51, 2.25, 2.5, ink);
    dot(75, 44.6, 2.25, 2.5, ink);
    shape("M41 45 Q43 40 48 40 M69 38 Q73 34 78 36", null, ink, 2.15);
    shape("M42 68 Q47 69 51 65 Q61 70 74 57 Q80 59 82 53 Q82 63 78 65 Q72 74 60 75 Q50 77 42 68 Z", red, ink, 1.4);
    shape("M50 68 Q62 72 75 61 Q65 75 53 72 Z", paper, null);
    dot(61, 55.9, 7.3, 5.9, red, ink, -.23);
    dot(59.1, 53.6, 2.1, 1, paper, "", -.4);
    dot(41, 61.5, 1.4, 1.4, ink);
    dot(45.6, 60.2, 1.1, 1.1, ink);
    dot(81, 55, 1.1, 1.1, ink);
    shape("M32 37 Q39 30 40 19 Q40 13 46 13 Q52 14 58 15 Q66 14 71 8 Q77 4 80 9 L88 29 Z", gold);
    shape("M38 31 Q60 34 85 19 L87 25 Q62 40 36 38 Z", red, ink, 1.35);
    shape("M9 29 Q12 24 16 30 Q24 41 42 35 Q66 31 85 21 Q99 14 105 19 Q111 22 112 28 Q111 31 107 30 Q99 28 94 32 Q65 52 28 46 Q14 44 9 29 Z", gold);
    shape("M25 43 Q43 46 61 40 M94 25 Q101 21 105 23", null, ink, 1.25);
  }

  function harlequin(shape, dot) {
    const plum = "#58405f";
    const ruby = "#b73848";
    // The split cap has a long, drooping point on each side.
    shape("M41 72 Q51 78 61 78 Q73 74 79 68 L86 82 L75 81 L71 93 L61 85 L51 96 L47 86 L35 88 Z", plum);
    shape("M51 91 L56 79 Q62 80 68 76 L62 85 Z M72 89 L73 75 L81 79 Z", ruby, null);
    shape("M35 46 Q24 33 37 23 Q48 13 64 16 Q80 13 88 25 Q98 42 84 58 L37 63 Z", ink);
    shape("M38 49 Q30 46 31 55 Q32 61 39 61 M83 42 Q91 38 91 45 Q90 53 84 54", paper);
    shape("M38 34 Q57 23 79 27 Q87 36 86 48 Q86 66 72 78 Q65 84 57 80 Q43 73 39 61 Q35 49 38 34 Z", paper);
    shape("M49 38 L55 47 L48 60 L41 49 Z", plum, ink, 1.1);
    shape("M71 34 L80 41 L75 55 L66 45 Z", ruby, ink, 1.1);
    shape("M42 50 Q47 44 53 47 Q48 51 43 51 Z M68 44 Q72 39 78 41 Q74 45 69 46 Z", paper, null);
    dot(48, 48.1, 1.6, 2.1, ink);
    dot(73, 42.9, 1.6, 2.1, ink);
    shape("M56 55 Q60 49 64 52 Q69 56 64 59 Q59 62 55 58 Z", ruby, ink, 1.4);
    shape("M48 66 Q59 73 78 57 Q77 65 66 70 Q55 74 48 66 Z", ink);
    shape("M55 68 Q65 69 74 61 Q70 67 63 69 Z", paper, null);
    shape("M34 43 C30 36 25 24 20 23 Q14 22 13 36 Q5 22 14 13 Q29 0 56 18 Q59 20 62 23 Q77 3 95 6 Q108 8 108 24 Q105 20 101 18 Q94 18 90 28 L82 36 Q60 30 34 43 Z", plum);
    shape("M57 20 Q63 26 66 33 Q75 32 81 35 L89 27 Q97 11 102 16 Q88 2 70 14 L62 23 Z", ruby, null);
    shape("M33 42 Q49 31 64 31 Q75 28 83 32 L84 38 L77 36 L67 41 L62 36 L51 43 L47 39 L39 46 Z", gold, ink, 1.5);
    dot(13, 36.5, 4.1, 4.4, gold, ink);
    dot(108, 25, 4.1, 4.4, gold, ink);
  }

  function bubblegum(shape, dot) {
    const pink = "#ef81a4";
    const berry = "#bd426e";
    const blue = "#82bbc6";
    // Two candyfloss buns and a swept fringe frame the heart cheeks.
    shape("M34 64 Q20 68 17 56 Q9 53 11 42 Q4 33 13 26 Q13 15 25 15 Q31 5 40 11 Q52 9 54 24 L51 53 Z", pink);
    shape("M69 24 Q73 11 84 13 Q95 4 101 17 Q114 18 111 30 Q120 38 112 46 Q112 59 99 59 Q93 69 82 63 Z", blue);
    shape("M16 31 Q19 26 25 29 Q28 32 25 36 M25 17 Q33 12 36 19 M93 19 Q102 17 102 24 M102 38 Q108 35 110 40", null, ink, 1.7);
    shape("M43 79 Q52 73 62 77 Q74 71 82 81 L77 91 L67 85 L62 96 L54 86 L44 92 Z", pink);
    shape("M54 80 L60 87 L65 80 M71 79 L76 84", null, paper, 1.5);
    shape("M35 45 C35 28 52 20 69 23 C87 26 93 40 89 58 Q89 72 78 79 Q68 87 56 85 Q39 83 35 67 Q28 66 27 58 Q26 51 34 53 Z", paper);
    shape("M34 47 Q27 34 35 25 Q40 18 48 20 Q54 9 66 16 Q77 12 84 21 Q95 25 90 37 Q86 43 81 39 Q86 32 81 30 Q77 41 68 42 Q59 44 56 35 Q54 30 58 27 Q50 30 46 38 Q38 40 34 47 Z", pink);
    shape("M56 35 Q55 29 60 26 Q65 23 67 28 Q67 30 64 31 Q74 36 80 25 Q85 29 79 35 Q72 43 64 42 Q58 42 56 35 Z", blue, ink, 1.4);
    shape("M39 52 Q43 45 47 46 Q51 46 53 51 M66 51 Q70 44 74 46 Q77 46 79 49", null, berry, 2.5);
    shape("M41 55 Q46 51 51 54 M67 53 Q73 49 78 52", null, ink, 2.4);
    shape("M36 61 C34 56 39 55 41 59 C44 54 49 58 46 62 L42 68 Z M77 59 C75 54 80 53 82 56 C85 51 89 54 87 59 L82 65 Z", berry, null);
    dot(60, 58.4, 7.4, 6.1, pink, ink, -.1);
    dot(58, 56, 2, 1.1, paper, "", -.3);
    shape("M47 68 Q61 74 76 64 Q72 78 61 79 Q53 79 47 68 Z", ink);
    shape("M54 70 Q64 72 72 67 Q67 74 60 73 Z", paper, null);
    shape("M57 77 Q63 72 68 76 Q63 80 57 77 Z", pink, null);
  }

  function sunburst(shape, dot) {
    const orange = "#dc6c33";
    const yellow = "#efb846";
    // Uneven, flame-shaped rays form the outline of this sunny greasepaint face.
    shape("M53 23 Q55 12 61 4 Q62 14 67 22 L74 23 Q83 13 88 11 Q85 20 81 27 L85 31 Q98 25 106 26 Q100 32 92 39 L94 44 Q106 43 114 48 Q102 52 95 56 L94 61 Q105 66 109 73 Q98 69 88 71 L84 75 Q92 84 92 90 Q82 83 74 82 L71 83 Q72 92 66 97 Q62 88 56 84 L53 84 Q49 93 43 95 Q44 86 42 81 L39 78 Q28 84 21 82 Q25 76 30 70 L27 65 Q14 66 8 61 Q18 57 23 53 L24 48 Q12 44 8 38 Q18 37 29 39 L32 33 Q24 26 23 19 Q33 21 41 27 L46 25 Q42 15 45 8 Q50 15 53 23 Z", orange);
    shape("M61 10 L63 26 L56 26 Z M102 29 L85 41 L81 36 Z M106 69 L87 65 L89 60 Z M89 86 L75 78 L79 73 Z M44 90 L48 78 L53 80 Z M12 60 L28 53 L30 57 Z M26 22 L42 33 L37 36 Z", yellow, null);
    shape("M28 45 Q30 29 47 24 Q65 18 78 27 Q92 35 94 49 Q96 67 80 78 Q68 87 52 82 Q33 81 26 65 Q23 54 28 45 Z", yellow);
    shape("M33 49 Q34 39 42 36 Q53 33 59 41 Q67 31 80 38 Q90 44 86 58 Q87 71 75 77 Q60 83 47 77 Q32 71 32 58 Z", paper, ink, 1.55);
    shape("M36 51 L34 45 L40 45 L40 38 L45 43 L49 37 L50 44 L55 45 L53 53 Q44 48 36 54 Z M65 48 L64 42 L69 43 L71 36 L75 42 L80 37 L80 45 L85 44 L83 52 Q72 47 65 51 Z", orange, null);
    shape("M37 54 Q44 49 51 54 M66 51 Q73 46 80 51", null, ink, 2.2);
    dot(45, 53.4, 2.05, 2.7, ink);
    dot(73.5, 50.7, 2.05, 2.7, ink);
    dot(58.5, 56.5, 8.2, 6.7, orange, ink);
    dot(55.5, 54.2, 2.2, 1.2, paper, "", -.3);
    dot(40.5, 60, 4.4, 3.4, yellow);
    dot(79, 57.5, 4.4, 3.4, yellow);
    shape("M40 63 Q56 71 80 59 Q75 74 61 75 Q47 77 40 63 Z", ink);
    shape("M47 66 Q61 70 75 62 Q66 72 55 70 Z", paper, null);
    shape("M54 73 Q61 69 67 72 Q63 76 54 73 Z", orange, null);
  }

  paint(document.querySelector("#brand-face"), 120, 100, classic);
  for (const [name, draw] of Object.entries({ classic, pierrot, rodeo, harlequin, bubblegum, sunburst })) {
    paint(document.querySelector(`.swatch.${name} canvas`), 120, 100, draw);
  }
})();
