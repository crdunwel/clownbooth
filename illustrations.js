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

  function moonbeam(shape, dot) {
    const indigo = "#393063", lilac = "#9482b6", berry = "#914266";
    // A sleepy moon jester, with a bent nightcap and a collar of pointed petals.
    shape("M37 72 Q47 73 58 78 Q71 77 80 69 L89 80 L78 81 L76 91 L66 85 L60 96 L52 87 L42 92 L43 82 L32 83 Z", indigo);
    shape("M44 81 L48 78 M56 87 L59 81 M72 83 L74 77", null, lilac, 1.55);
    shape("M33 44 Q28 43 27 51 Q23 58 30 61 Q28 69 39 70 L83 66 Q94 66 90 59 Q98 52 89 46 L86 38 Z", indigo);
    shape("M35 47 Q27 43 28 52 Q29 58 36 59 M83 42 Q93 36 92 45 Q92 53 84 54", paper);
    shape("M34 42 Q34 24 52 20 Q72 16 84 30 Q94 43 86 62 Q79 78 66 81 Q52 84 41 71 Q32 60 34 42 Z", paper);
    shape("M49 38 Q37 39 37 49 Q38 59 49 59 Q41 54 42 47 Q42 42 49 38 Z M70 33 Q84 33 84 43 Q85 51 76 55 Q81 48 79 42 Q77 36 70 33 Z", indigo);
    shape("M39 47 Q39 43 42 41 M81 39 Q83 42 82 45", null, lilac, 1.55);
    shape("M44 49 Q50 54 55 47 M65 46 Q71 50 77 42", null, ink, 2.45);
    function star(x, y, size) {
      shape(`M${x} ${y-size} l${size*.3} ${size*.7} ${size*.7} ${size*.3} ${-size*.7} ${size*.3} ${-size*.3} ${size*.7} ${-size*.3} ${-size*.7} ${-size*.7} ${-size*.3} ${size*.7} ${-size*.3} Z`, gold, ink, 0.8);
    }
    star(44, 61, 4.3);
    star(81, 55.5, 4.1);
    dot(49, 59, 1.15, 1.15, gold);
    dot(76, 57.5, 1.15, 1.15, gold);
    shape("M50 67 Q54 69 59 65 Q61 63 63 65 Q65 62 68 63 Q73 64 77 59 Q75 68 68 72 Q60 77 55 72 Z", berry, ink, 1.25);
    shape("M54 69 Q64 72 73 65", null, ink, 1.1);
    dot(59, 54.6, 7.1, 5.8, "#9676a9", ink, -.18);
    dot(56.5, 52.7, 1.65, 1.0, paper);
    shape("M26 37 Q29 21 42 16 Q50 6 63 6 Q80 5 89 18 Q97 29 105 24 Q108 31 99 34 Q88 35 78 21 Q80 27 83 29 L71 30 Q50 29 34 43 Z", indigo);
    shape("M26 39 Q46 23 66 23 Q76 23 82 26 L84 31 Q69 28 57 32 Q40 36 32 45 Z", lilac);
    shape("M47 17 Q52 15 54 10 Q53 17 60 18 Q51 23 47 17 Z", gold, null);
    dot(68, 14.5, 1.65, 1.65, gold);
    star(102, 38, 5.5);
  }

  function peppermint(shape, dot) {
    const cherry = "#c92e47", mint = "#4d9185";
    // A wrapped sweet forms a tilted pillbox over two peppermint cheeks.
    shape("M37 71 Q29 69 32 61 Q25 58 29 52 Q23 42 32 34 Q40 21 60 25 Q85 21 92 38 Q98 43 92 50 Q97 57 89 63 Q88 73 80 72 Z", cherry);
    shape("M44 74 Q50 72 61 78 Q73 72 80 73 L88 85 L77 85 Q77 93 70 91 L61 86 Q54 94 47 90 L47 85 L36 87 Z", paper);
    shape("M42 84 L46 76 L51 77 L46 85 Z M53 90 L61 78 L65 79 L58 89 Z M71 89 L76 77 L80 79 L75 88 Z", cherry, null);
    shape("M34 48 Q26 44 27 53 Q28 59 35 60 M85 47 Q94 43 93 51 Q92 59 85 58", paper);
    shape("M34 46 Q34 28 52 23 Q70 20 82 32 Q90 40 88 56 Q87 72 72 81 Q57 87 46 78 Q36 71 34 58 Q33 51 34 46 Z", paper);
    shape("M35 47 Q37 36 43 35 Q51 33 55 46 Q47 40 40 47 Q37 49 35 47 Z M64 44 Q69 30 77 32 Q83 32 87 42 Q81 40 76 39 Q70 39 64 44 Z", "#ffead6", ink, 1.2);
    shape("M36 43 Q38 38 40 37 L42 44 L39 47 Z M43 35 Q46 34 48 36 L50 42 L46 42 Z M65 42 L68 36 L71 40 Z M73 33 Q76 31 78 33 L80 40 L76 39 Z M81 34 Q84 37 85 39 L86 42 L83 41 Z", cherry, null);
    shape("M40 51 Q46 47 53 50 M67 48 Q74 44 81 48", null, ink, 2.2);
    dot(48, 50.7, 2.1, 2.8, ink);
    dot(74.5, 48.3, 2.1, 2.8, ink);
    function sweet(x, y) {
      dot(x, y, 6.3, 6.3, paper, ink);
      shape(`M${x} ${y} q-2 -4 -5.4 -2.8 q1.3 -3 4.2 -3.3 q-2 2.7 1.2 6.1 Z m0 0 q3.9 -1.9 2.7 -5.4 q3 1.3 3.4 4.1 q-2.8 -1.9 -6.1 1.3 Z m0 0 q2.2 3.8 5.5 2.4 q-.7 3 -4.1 3.5 q2 -2.8 -1.4 -5.9 Z m0 0 q-3.8 2 -2.5 5.4 q-3 -1.3 -3.6 -4.3 q3.1 1.7 6.1 -1.1 Z`, cherry, null);
    }
    sweet(40.5, 59);
    sweet(81.4, 56.6);
    dot(61.2, 54.8, 7.7, 6.2, cherry, ink, -.08);
    dot(58.4, 52.7, 2, 1.1, paper);
    shape("M45 66 Q50 69 57 66 Q60 64 62 66 Q66 62 70 64 Q76 64 80 60 Q77 72 66 76 Q54 80 45 66 Z", cherry, ink, 1.5);
    shape("M50 68 Q63 72 76 65 Q70 72 62 73 Q54 73 50 68 Z", paper, null);
    shape("M23 20 L17 10 L27 14 L31 6 L36 14 L40 10 L43 23 L36 31 L21 31 L26 25 L17 24 Z M66 16 L74 8 L78 13 L87 8 L84 16 L92 18 L81 22 L86 27 L75 27 L67 22 Z", "#93beb1");
    shape("M22 16 L36 24 M76 20 L83 17", null, mint, 1.5);
    shape("M35 24 Q36 17 48 13 L59 10 Q66 8 70 14 Q74 20 70 25 L44 34 Q35 34 35 24 Z", paper);
    shape("M36 22 Q38 17 44 15 L52 31 L45 33 Z M52 12 L58 10 L68 25 L61 27 Z", cherry, null);
    shape("M31 35 Q49 29 74 18 Q78 18 77 22 Q57 34 34 39 Q30 39 31 35 Z", cherry);
  }

  function lucky(shape, dot) {
    const emerald = "#198554", green = "#347454", saffron = "#eab552";
    shape("M42 75 Q49 71 61 73 Q74 69 79 73 L86 89 L71 87 L62 95 L53 87 L38 89 Z", green);
    shape("M45 83 L53 77 L61 81 L71 74 L79 80 L72 86 L62 84 L54 88 Z", saffron, ink, 1.4);
    shape("M30 44 Q24 38 30 34 Q28 27 39 25 Q50 16 68 21 Q79 18 89 29 Q97 29 94 38 Q101 45 93 52 Q95 62 87 65 L33 66 Q24 64 27 56 Q21 49 30 44 Z", "#523a2c");
    shape("M35 46 Q26 41 26 50 Q26 58 35 58 M85 44 Q95 40 95 47 Q95 55 86 56", paper);
    shape("M33 43 Q34 30 49 25 Q66 18 79 27 Q88 32 88 47 Q91 63 78 75 Q68 84 56 82 Q40 79 35 66 Q32 58 33 43 Z", paper);
    function clover(x, y) {
      shape(`M${x} ${y} c-3 2 -9 1 -9 -3 c-1 -4 4 -6 7 -2 c-4 -7 2 -11 5 -8 c2 1.7 1.5 5 -1 7 c4 -4 9 -3 8 1 c-.6 4 -4.8 5.5 -8.5 4.4 q.3 2 2 3 l-1.4 1 q-2 -2 -2.1 -3.4 Z`, emerald, ink, .9);
      shape(`M${x} ${y-1} l-3.6 -2.8 m4.5 2.4 l1.2 -5.3`, null, "#a5cb92", .95);
    }
    clover(45.6, 45.1);
    clover(74.3, 41.7);
    shape("M38 51 Q44 47 52 50 M67 47 Q73 43 81 46", null, ink, 2.3);
    dot(47, 50.9, 2.15, 2.75, ink);
    dot(74.9, 47.2, 2.1, 2.72, ink);
    dot(59.4, 54.8, 7.2, 6, emerald, ink, -.12);
    dot(57, 52.8, 1.8, 1.0, "#d6e7bb");
    for (const [x, y, radius] of [[39,59,2.2],[45,57.4,1.65],[42.6,62.1,1.5],[78,54.3,1.7],[84,55.6,2.1],[81.4,59,1.5]]) {
      dot(x, y, radius, radius, saffron, "#8b642a");
    }
    shape("M44 65 Q50 68 55 65 Q59 63 62 66 Q66 61 70 63 Q77 64 82 58 Q80 70 67 75 Q54 82 44 65 Z", "#99465d", ink, 1.4);
    shape("M49 67 Q63 72 77 63 Q67 73 58 73 Q53 72 49 67 Z", paper, null);
    shape("M37 31 Q38 23 35 14 Q34 10 40 9 L65 4 Q72 2 72 9 Q72 15 76 22 L77 28 Z", green);
    shape("M37 23 L74 15 L77 22 L37 30 Z", ink, null);
    shape("M52 22 L63 20 L64 25 L53 27 Z", saffron, ink, 1);
    shape("M56 23 L61 22 L61 24 L56 25 Z", ink, null);
    shape("M24 32 Q49 30 75 20 Q83 16 87 17 Q91 20 82 25 Q62 35 34 38 Q22 39 24 32 Z", green);
    shape("M32 34 Q53 32 69 26", null, "#9ac29a", 1.2);
  }

  paint(document.querySelector("#brand-face"), 120, 100, classic);
  for (const [name, draw] of Object.entries({ classic, pierrot, rodeo, harlequin, bubblegum, sunburst, moonbeam, peppermint, lucky })) {
    paint(document.querySelector(`.swatch.${name} canvas`), 120, 100, draw);
  }
})();
