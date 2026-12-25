// Draws the falling notes, the glowing hit line, sparks and the 88-key keyboard.
(function (root) {
  'use strict';

  const FIRST_KEY = 21;
  const LAST_KEY = 108;
  const BLACK_PITCHES = new Set([1, 3, 6, 8, 10]);
  const LOOK_AHEAD_SECONDS = 3.5;
  const MAX_SPARKS = 900;
  const FELT_HEIGHT = 6;
  const BLACK_KEY_LENGTH = 0.63;
  const COLORS = {
    right: { main: '#c13cff', light: '#f1b8ff', dark: '#8a1fc4' },
    left: { main: '#4f6bff', light: '#c2ccff', dark: '#2f43c4' },
    user: { main: '#ffffff', light: '#ffffff', dark: '#d8d0e8' },
    wrong: { main: '#ff3b6b', light: '#ffb3c4', dark: '#c4123f' },
  };
  const DISPLAY_FONT = 'Didot, "Bodoni 72", Georgia, serif';
  const TEXT_FONT = '-apple-system, BlinkMacSystemFont, system-ui, sans-serif';

  const isBlack = (midi) => BLACK_PITCHES.has(midi % 12);

  // Horizontal position of every piano key for a given canvas width.
  function keyLayout(width) {
    const keys = new Map();
    let whiteCount = 0;
    for (let midi = FIRST_KEY; midi <= LAST_KEY; midi++) if (!isBlack(midi)) whiteCount++;
    const whiteWidth = width / whiteCount;
    const blackWidth = whiteWidth * 0.62;
    let x = 0;
    for (let midi = FIRST_KEY; midi <= LAST_KEY; midi++) {
      if (isBlack(midi)) {
        keys.set(midi, { x: x - blackWidth / 2, width: blackWidth, black: true });
      } else {
        keys.set(midi, { x, width: whiteWidth, black: false });
        x += whiteWidth;
      }
    }
    return keys;
  }

  function createRenderer(canvas) {
    const ctx = canvas.getContext('2d');
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const sparks = [];
    let width = 0;
    let height = 0;
    let keys = new Map();

    function resize() {
      const ratio = window.devicePixelRatio || 1;
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      keys = keyLayout(width);
    }

    function fillRounded(x, y, w, h, radii) {
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, radii);
      ctx.fill();
    }

    function verticalGradient(top, bottom, stops) {
      const gradient = ctx.createLinearGradient(0, top, 0, bottom);
      stops.forEach(([offset, color]) => gradient.addColorStop(offset, color));
      return gradient;
    }

    // Faint lanes under the black keys make it easier to follow a note down to its key.
    function drawGuides(hitY) {
      ctx.fillStyle = 'rgba(237, 232, 221, 0.022)';
      for (const key of keys.values()) if (key.black) ctx.fillRect(key.x, 0, key.width, hitY);
      ctx.fillStyle = 'rgba(237, 232, 221, 0.09)';
      for (const [midi, key] of keys) if (midi % 12 === 0) ctx.fillRect(Math.round(key.x), 0, 1, hitY);
    }

    function drawBarLines(scene, hitY) {
      const pixelsPerSecond = hitY / LOOK_AHEAD_SECONDS;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.font = `13px ${DISPLAY_FONT}`;
      for (const bar of scene.bars) {
        const y = hitY - (bar.time - scene.time) * pixelsPerSecond;
        if (y < 0 || y > hitY) continue;
        ctx.fillStyle = 'rgba(200, 163, 91, 0.28)';
        ctx.fillRect(0, Math.round(y), width, 1);
        ctx.fillStyle = '#c8a35b';
        ctx.fillText(String(bar.number), 7, y - 2);
      }
    }

    function drawFallingNotes(scene, hitY) {
      const pixelsPerSecond = hitY / LOOK_AHEAD_SECONDS;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const note of scene.notes) {
        const bottom = hitY - (note.start - scene.time) * pixelsPerSecond;
        const top = bottom - note.duration * pixelsPerSecond;
        if (bottom < 0 || top > hitY) continue;
        const key = keys.get(note.midi);
        const color = COLORS[note.hand];
        const w = key.black ? key.width : key.width - 4;
        const x = key.x + (key.width - w) / 2;
        const h = Math.max(4, bottom - top - 2);
        const radius = Math.min(6, w / 2, h / 2);

        ctx.globalAlpha = note.dimmed ? 0.28 : 1;
        ctx.shadowColor = color.main;
        ctx.shadowBlur = 18;
        // Brightest where the note is about to meet its key.
        ctx.fillStyle = verticalGradient(top, top + h, key.black
          ? [[0, color.dark], [1, color.main]]
          : [[0, color.dark], [0.55, color.main], [1, color.light]]);
        fillRounded(x, top, w, h, radius);
        ctx.shadowBlur = 0;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.34)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(x + 0.5, top + 0.5, w - 1, h - 1, radius);
        ctx.stroke();

        if (note.label && h > 14) {
          ctx.fillStyle = '#17091f';
          ctx.font = `700 ${Math.min(12, w * 0.75)}px ${TEXT_FONT}`;
          ctx.fillText(note.label, x + w / 2, Math.min(bottom - 11, hitY - 11));
        }
        ctx.globalAlpha = 1;
      }
    }

    function drawHitLine(hitY, clock) {
      ctx.save();
      ctx.shadowColor = '#d46bff';
      ctx.shadowBlur = 16;
      for (const [offset, alpha, lineWidth] of [[0, 1, 2], [1.7, 0.45, 1]]) {
        ctx.strokeStyle = `rgba(232, 170, 255, ${alpha})`;
        ctx.lineWidth = lineWidth;
        ctx.beginPath();
        for (let x = 0; x <= width; x += 6) {
          const wobble = reduceMotion ? 0 : Math.sin(x * 0.11 + clock * 7 + offset) * Math.sin(x * 0.037 - clock * 4) * 2.5;
          ctx.lineTo(x, hitY + wobble);
        }
        ctx.stroke();
      }
      ctx.restore();
    }

    // The strip of red felt that sits behind the keys of a grand piano.
    function drawFelt(top) {
      ctx.fillStyle = verticalGradient(top, top + FELT_HEIGHT, [[0, '#4a0f18'], [0.45, '#a3293a'], [1, '#5d121e']]);
      ctx.fillRect(0, top, width, FELT_HEIGHT);
    }

    // A key is a face with a front lip below it; pressing it hides most of the lip.
    function drawKey(key, top, keyboardHeight, lit, resting) {
      const length = key.black ? keyboardHeight * BLACK_KEY_LENGTH : keyboardHeight;
      const x = key.black ? key.x : key.x + 0.75;
      const w = key.black ? key.width : key.width - 1.5;
      const lip = key.black ? 7 : 6;
      const sink = lit ? lip - 2 : 0;
      const radii = [0, 0, 4, 4];

      if (key.black) {
        ctx.fillStyle = 'rgba(0, 0, 0, 0.4)';
        fillRounded(x + 2, top, w, length + 4, radii);
      }
      ctx.fillStyle = key.black ? '#050406' : '#8f877a';
      fillRounded(x, top, w, length, radii);

      if (lit) {
        const color = COLORS[lit.color];
        ctx.shadowColor = color.main;
        ctx.shadowBlur = lit.due ? 26 + 10 * Math.sin(performance.now() / 120) : 20;
        ctx.fillStyle = verticalGradient(top, top + length, [[0, color.light], [1, color.main]]);
      } else {
        ctx.fillStyle = resting;
      }
      fillRounded(x, top, w, length - lip + sink, radii);
      ctx.shadowBlur = 0;

      if (key.black && !lit) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.13)';
        fillRounded(x + w * 0.18, top, w * 0.64, length - lip - 5, [0, 0, 3, 3]);
      }
    }

    // Computer keys are shown as small key caps near the front of each piano key.
    function drawKeyCap(label, centre, y, keyWidth, onDark) {
      const size = Math.min(19, keyWidth - 3);
      ctx.fillStyle = onDark ? '#2a262c' : '#fbf8f1';
      ctx.strokeStyle = onDark ? '#5a545c' : '#a89f90';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(centre - size / 2, y - size / 2, size, size, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = onDark ? '#ede8dd' : '#201c24';
      ctx.font = `600 ${Math.min(11.5, size * 0.72)}px ${TEXT_FONT}`;
      ctx.fillText(label, centre, y + 0.5);
    }

    function drawKeyboard(scene, top, keyboardHeight) {
      const bottom = top + keyboardHeight;
      const ivory = verticalGradient(top, bottom, [[0, '#cfc8b9'], [0.12, '#ece7da'], [1, '#f8f4ea']]);
      const ebony = verticalGradient(top, top + keyboardHeight * BLACK_KEY_LENGTH, [[0, '#09080a'], [0.8, '#1c191f'], [1, '#332f37']]);
      ctx.fillStyle = '#050406';
      ctx.fillRect(0, top, width, keyboardHeight);
      for (const black of [false, true]) {
        for (const [midi, key] of keys) {
          if (key.black === black) drawKey(key, top, keyboardHeight, scene.litKeys.get(midi), black ? ebony : ivory);
        }
      }

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const [midi, key] of keys) {
        const centre = key.x + key.width / 2;
        const label = scene.keyLabels.get(midi);
        const length = key.black ? keyboardHeight * BLACK_KEY_LENGTH : keyboardHeight;
        if (label) drawKeyCap(label, centre, top + length - 20, key.width, key.black);
        if (midi % 12 === 0) {
          ctx.fillStyle = '#7d7468';
          ctx.font = `${Math.min(12, key.width * 0.55)}px ${DISPLAY_FONT}`;
          ctx.fillText(`C${midi / 12 - 1}`, centre, bottom - (label ? 41 : 18));
        }
      }
    }

    function updateSparks(scene, hitY, dt) {
      if (reduceMotion) return;
      for (const { midi, color } of scene.emitters) {
        const key = keys.get(midi);
        if (!key || sparks.length >= MAX_SPARKS) continue;
        for (let i = 0; i < 2; i++) {
          sparks.push({
            x: key.x + key.width / 2,
            y: hitY,
            vx: (Math.random() - 0.5) * 110,
            vy: -40 - Math.random() * 170,
            life: 0.5 + Math.random() * 0.8,
            size: 0.7 + Math.random() * 1.1,
            color: COLORS[color].light,
          });
        }
      }
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let i = sparks.length - 1; i >= 0; i--) {
        const spark = sparks[i];
        spark.life -= dt;
        if (spark.life <= 0) {
          sparks.splice(i, 1);
          continue;
        }
        spark.vy += 90 * dt;
        spark.x += spark.vx * dt;
        spark.y += spark.vy * dt;
        ctx.globalAlpha = Math.min(1, spark.life);
        ctx.fillStyle = spark.color;
        ctx.beginPath();
        ctx.arc(spark.x, spark.y, spark.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    function drawFlares(scene, hitY) {
      const radius = Math.min(60, keys.get(FIRST_KEY).width * 1.8);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (const { midi, color } of scene.emitters) {
        const key = keys.get(midi);
        if (!key) continue;
        const x = key.x + key.width / 2;
        const glow = ctx.createRadialGradient(x, hitY, 0, x, hitY, radius);
        glow.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
        glow.addColorStop(0.25, `${COLORS[color].main}aa`);
        glow.addColorStop(1, `${COLORS[color].main}00`);
        ctx.fillStyle = glow;
        ctx.fillRect(x - radius, hitY - radius, radius * 2, radius * 2);
      }
      ctx.restore();
    }

    // Timing verdicts rising from the keys, the running combo and the count-in.
    function drawCoaching(scene, hitY) {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `700 15px ${TEXT_FONT}`;
      for (const popup of scene.popups) {
        const key = keys.get(popup.midi);
        if (!key) continue;
        ctx.globalAlpha = 1 - popup.age;
        ctx.fillStyle = popup.color;
        const x = Math.min(width - 36, Math.max(36, key.x + key.width / 2));
        ctx.fillText(popup.text, x, hitY - 34 - (reduceMotion ? 0 : popup.age * 46));
      }
      ctx.globalAlpha = 1;
      if (scene.combo >= 3) {
        ctx.textAlign = 'right';
        ctx.fillStyle = '#ede8dd';
        ctx.font = `44px ${DISPLAY_FONT}`;
        ctx.fillText(String(scene.combo), width - 24, 38);
        ctx.fillStyle = '#9b948a';
        ctx.font = `12px ${TEXT_FONT}`;
        ctx.fillText('in Folge', width - 24, 68);
      }
      if (scene.countIn !== null) {
        ctx.textAlign = 'center';
        ctx.strokeStyle = '#c8a35b';
        ctx.lineWidth = 2;
        ctx.fillStyle = 'rgba(10, 9, 11, 0.85)';
        ctx.beginPath();
        ctx.arc(width / 2, hitY / 2, 74, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#ede8dd';
        ctx.font = `84px ${DISPLAY_FONT}`;
        ctx.fillText(String(scene.countIn), width / 2, hitY / 2 + 4);
      }
    }

    // scene: { time, clock, notes, litKeys: Map(midi -> {color, due}), keyLabels: Map, emitters: [{midi, color}],
    //          bars: [{time, number}], popups: [{midi, text, color, age 0..1}], combo, countIn }
    function draw(scene, dt) {
      const whiteWidth = keys.get(FIRST_KEY).width;
      const keyboardHeight = Math.min(height * 0.32, whiteWidth * 6.4);
      const keysTop = height - keyboardHeight;
      const hitY = keysTop - FELT_HEIGHT;
      ctx.fillStyle = verticalGradient(0, hitY, [[0, '#000000'], [1, '#0b0810']]);
      ctx.fillRect(0, 0, width, height);
      drawGuides(hitY);
      drawBarLines(scene, hitY);
      drawFallingNotes(scene, hitY);
      drawFelt(hitY);
      drawKeyboard(scene, keysTop, keyboardHeight);
      drawHitLine(hitY, scene.clock);
      drawFlares(scene, hitY);
      updateSparks(scene, hitY, dt);
      drawCoaching(scene, hitY);
    }

    // The stage also changes size when the console wraps or unwraps, not only with the window.
    new ResizeObserver(resize).observe(canvas);
    resize();
    return { draw };
  }

  root.Renderer = { createRenderer };
})(this);
