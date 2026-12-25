// Connects the controls, the practice session, sound and drawing.
(function () {
  'use strict';

  const NOTE_NAMES = ['C', 'Cis', 'D', 'Dis', 'E', 'F', 'Fis', 'G', 'Gis', 'A', 'Ais', 'H'];
  const FEEDBACK = {
    perfect: { text: 'Perfekt', color: '#7dffb2' },
    good: { text: 'Gut', color: '#f1b8ff' },
    early: { text: 'Zu früh', color: '#ffd166' },
    late: { text: 'Zu spät', color: '#ffd166' },
    missed: { text: 'Verpasst', color: '#ff3b6b' },
  };
  const POPUP_SECONDS = 0.8;
  const CLICK_AHEAD_SECONDS = 0.1;
  const INSTRUMENT_KEY = 'glimmertasten.instrument';
  const $ = (id) => document.getElementById(id);

  const songs = [...Songs.SONGS];
  const renderer = Renderer.createRenderer($('stage'));
  const synth = Synth.createSynth();
  const held = new Set(); // keys the player is holding down
  const wrongHeld = new Set();
  let wantedInstrument; // the latest choice, perhaps still loading
  let soundingInstrument;
  let midiConnected = false;
  let playing = false;
  let session;
  let song;
  let loop = { from: null, to: null };
  let popups = [];
  // Metronome beats still to be scheduled in the current run, count-in first.
  let ticks = [];
  let countIn = [];
  let runStart = 0; // where the current run begins, after its count-in
  let weakestBar = null;
  let previous = performance.now();

  let analysis = null; // cancels the audio file being recognised

  const choice = (name) => document.querySelector(`input[name="${name}"]:checked`).value;
  const mode = () => choice('mode');
  const hand = () => choice('hand');
  const speed = () => Number($('speed').value);

  function setSpeed(value) {
    $('speed').value = String(value);
    $('speed-value').textContent = `${Math.round(value * 100)}%`;
  }

  // Starts counting from `target`. In playing mode a bar of clicks leads in.
  function cue(target, keep) {
    synth.stopSong();
    countIn = mode() === 'play' ? Practice.countInBeats(song.beats, target) : [];
    const lead = countIn.length ? target - countIn[0].time : Practice.LEAD_IN;
    session.seek(target, lead, keep);
    runStart = target;
    ticks = [...countIn, ...song.beats.filter((beat) => beat.time >= target - 1e-6)];
    popups = [];
  }

  function newSession() {
    session = Practice.createSession(song.notes, { mode: mode(), hand: hand(), beats: song.beats });
    cue(0, false);
    setPlaying(false);
    hideResult();
    for (const element of document.querySelectorAll('.play-only')) element.hidden = mode() !== 'play';
  }

  const percentOfSong = (time) => `${(100 * time) / session.duration}%`;

  function drawBarMarks() {
    $('bar-marks').replaceChildren(...session.bars.slice(1).map((time) => {
      const mark = document.createElement('span');
      mark.style.left = percentOfSong(time);
      return mark;
    }));
  }

  function selectSong(index) {
    song = songs[index];
    $('song').value = String(index);
    loop = { from: null, to: null };
    newSession();
    drawBarMarks();
    updateLoopButtons();
  }

  function setPlaying(value) {
    playing = value;
    $('play').textContent = playing ? 'Pause' : 'Start';
    $('play').dataset.playing = String(playing);
    if (!playing) synth.stopSong();
  }

  function restart() {
    synth.resume();
    hideResult();
    cue(loop.from ?? 0, false);
    setPlaying(true);
  }

  function togglePlay() {
    synth.resume();
    if (playing) {
      setPlaying(false);
      return;
    }
    if (session.finished) {
      restart();
      return;
    }
    // To keep the beat, resume from the start of the bar with a new count-in.
    if (mode() === 'play') {
      const bar = session.bars[Practice.barIndexAt(session.bars, session.time)];
      const target = Math.max(loop.from ?? 0, bar);
      cue(target, target > 0);
    }
    hideResult();
    setPlaying(true);
  }

  function addPopup(midi, grade) {
    popups.push({ midi, ...FEEDBACK[grade], born: performance.now() });
  }

  // Key events happen between two frames; place them on the song's timeline precisely.
  function songTimeOf(timeStamp) {
    const offset = Math.max(-0.1, Math.min(0.1, (timeStamp - previous) / 1000));
    return session.time + offset * speed();
  }

  const handlers = {
    noteOn(midi, velocity, timeStamp) {
      synth.resume();
      synth.noteOn(`user:${midi}`, midi, velocity);
      held.add(midi);
      if (!playing || mode() === 'listen') return;
      const at = songTimeOf(timeStamp);
      // Keys tried out during the count-in are not mistakes.
      if (mode() === 'play' && at < runStart - Practice.HIT_WINDOW * speed()) return;
      const result = session.press(midi, at, speed());
      if (!result) wrongHeld.add(midi);
      else if (mode() === 'play') addPopup(midi, result.grade);
    },
    noteOff(midi) {
      synth.noteOff(`user:${midi}`);
      held.delete(midi);
      wrongHeld.delete(midi);
    },
    sustain(down) {
      synth.sustain(down);
    },
  };

  function onMidiStatus(names, problem) {
    midiConnected = names.length > 0;
    let text = midiConnected ? names.join(', ') : 'Kein MIDI-Keyboard: Computertastatur aktiv';
    if (problem) text = 'MIDI nicht verfügbar: Computertastatur aktiv';
    $('midi-status').textContent = text;
    $('midi-device').title = problem ?? '';
    $('midi-device').dataset.connected = String(midiConnected);
    $('keyboard-help').hidden = midiConnected;
  }

  const computerKeyboard = Input.connectComputerKeyboard(handlers, { togglePlay, restart });
  Input.connectMidi(handlers, onMidiStatus);

  function labelFor(midi, hand) {
    return midiConnected ? NOTE_NAMES[midi % 12] : Input.labelFor(midi, hand, computerKeyboard.base);
  }

  function barLabel(bar) {
    const last = Math.min(bar + 2, session.bars.length);
    return last > bar + 1 ? `Takt ${bar + 1}–${last}` : `Takt ${bar + 1}`;
  }

  function hideResult() {
    $('result').hidden = true;
  }

  // Shows how the run went and lets the tempo trainer react to it.
  function finishRun(until) {
    if (mode() !== 'play') return;
    const summary = session.summary(until);
    if (summary.total === 0) return;

    const percent = Math.round(summary.accuracy * 100);
    $('result-title').textContent = `${percent} % im Takt`;
    const counts = [
      ['perfekt', summary.perfect], ['gut', summary.good], ['verpasst', summary.missed],
      ['zu früh', summary.early], ['zu spät', summary.late], ['falsch', summary.wrong],
    ];
    $('result-counts').replaceChildren(...counts.map(([label, value]) => {
      const entry = document.createElement('div');
      const term = document.createElement('dt');
      term.textContent = label;
      const detail = document.createElement('dd');
      detail.textContent = String(value);
      entry.append(term, detail);
      return entry;
    }));

    const lines = [];
    if (summary.meanOffset !== null) {
      const milliseconds = Math.round(summary.meanOffset * 1000);
      lines.push(Math.abs(milliseconds) < 25
        ? 'Dein Timing sitzt.'
        : `Du spielst im Schnitt ${Math.abs(milliseconds)} ms ${milliseconds < 0 ? 'zu früh' : 'zu spät'}.`);
    }
    if ($('trainer').checked) {
      const faster = Practice.nextSpeed(speed(), summary);
      if (faster !== speed()) {
        setSpeed(faster);
        lines.push(`Neues Tempo: ${Math.round(faster * 100)}%.`);
      }
    }
    $('result-advice').textContent = lines.join(' ');

    weakestBar = summary.weakestBar;
    $('practise-weakest').hidden = weakestBar === null;
    if (weakestBar !== null) $('practise-weakest').textContent = `${barLabel(weakestBar)} üben`;
    $('result').hidden = false;
  }

  function buildScene(now) {
    const listen = mode() === 'listen';
    const notes = [];
    song.notes.forEach((note, index) => {
      const state = session.noteState(index);
      // 'skipped' notes lie before the point playback jumped to; they are not part of this run.
      if (state === 'hit' || state === 'skipped') return;
      const dimmed = !listen && hand() !== 'both' && note.hand !== hand();
      notes.push({ ...note, dimmed, label: dimmed ? '' : labelFor(note.midi, note.hand) });
    });

    const litKeys = new Map();
    const emitters = [];
    for (const note of session.sounding) {
      litKeys.set(note.midi, { color: note.hand });
      emitters.push({ midi: note.midi, color: note.hand });
    }
    const due = playing ? session.dueNotes() : [];
    for (const note of due) litKeys.set(note.midi, { color: note.hand, due: true });
    for (const midi of held) {
      const color = wrongHeld.has(midi) ? 'wrong' : litKeys.get(midi)?.color ?? 'right';
      litKeys.set(midi, { color });
      if (color !== 'wrong') emitters.push({ midi, color });
    }

    const keyLabels = new Map();
    if (!midiConnected) {
      for (let midi = 21; midi <= 108; midi++) {
        const label = Input.labelFor(midi, midi < 60 ? 'left' : 'right', computerKeyboard.base);
        if (label) keyLabels.set(midi, label);
      }
    }
    for (const note of due) keyLabels.set(note.midi, labelFor(note.midi, note.hand));

    popups = popups.filter((popup) => (now - popup.born) / 1000 < POPUP_SECONDS);
    const counting = playing ? countIn.filter((beat) => beat.time <= session.time).length : 0;

    return {
      time: session.time,
      clock: now / 1000,
      notes,
      litKeys,
      keyLabels,
      emitters,
      bars: session.bars.map((time, index) => ({ time, number: index + 1 })),
      popups: popups.map((popup) => ({ ...popup, age: (now - popup.born) / 1000 / POPUP_SECONDS })),
      combo: mode() === 'play' ? session.combo : 0,
      countIn: session.time < runStart && counting > 0 ? counting : null,
    };
  }

  function statusText() {
    if (mode() === 'listen') return playing ? 'Hör zu und schau, welche Tasten leuchten.' : 'Start spielt dir das Stück vor.';
    if (session.waiting && playing) {
      const names = session.dueNotes().map((n) => {
        const label = labelFor(n.midi, n.hand);
        const name = NOTE_NAMES[n.midi % 12];
        if (midiConnected) return name;
        return label ? `${label} (${name})` : `${name}: Oktave mit den Pfeiltasten verschieben`;
      });
      return `Drücke ${names.join('  +  ')}`;
    }
    const { perfect, good, early, late, wrong } = session.summary(session.time);
    const hits = perfect + good + early + late;
    if (session.finished) return `Fertig: ${hits} Treffer, ${wrong} falsche Tasten`;
    if (!playing && hits + wrong === 0) return 'Bereit, wenn du es bist';
    return `${hits} Treffer, ${wrong} falsch`;
  }

  function scheduleClicks() {
    while (ticks.length && ticks[0].time <= session.time + CLICK_AHEAD_SECONDS * speed()) {
      const tick = ticks.shift();
      const counting = countIn.includes(tick);
      if (counting || (mode() === 'play' && $('metronome').checked)) {
        synth.click(Math.max(0, (tick.time - session.time) / speed()), tick.beat === 0);
      }
    }
  }

  function step(dt) {
    scheduleClicks();
    const { started, ended, missed } = session.advance(dt * speed(), speed());
    for (const note of ended) synth.noteOff(`song:${note.midi}`);
    for (const note of started) synth.noteOn(`song:${note.midi}`, note.midi, note.velocity);
    for (const note of missed) addPopup(note.midi, 'missed');

    // Wait out the late window before closing a loop pass.
    if (loop.to !== null && session.time >= loop.to + Practice.HIT_WINDOW * speed()) {
      finishRun(loop.to);
      cue(loop.from, false);
    } else if (session.finished) {
      setPlaying(false);
      finishRun(Infinity);
    }
  }

  function frame(now) {
    // Cap the step so a background tab does not jump through the song.
    const dt = Math.max(0, Math.min(0.1, (now - previous) / 1000));
    previous = now;
    if (playing) step(dt);

    renderer.draw(buildScene(now), dt);
    const text = statusText();
    if ($('status').textContent !== text) $('status').textContent = text;
    const played = Math.max(0, Math.min(session.time, session.duration));
    $('progress').value = String(played / session.duration);
    $('progress').parentElement.style.setProperty('--played', percentOfSong(played));
    const position = `Takt ${Practice.barIndexAt(session.bars, session.time) + 1} / ${session.bars.length}`;
    if ($('position').textContent !== position) $('position').textContent = position;
    requestAnimationFrame(frame);
  }

  function updateLoopButtons() {
    $('loop-from').setAttribute('aria-pressed', String(loop.from !== null));
    $('loop-to').setAttribute('aria-pressed', String(loop.to !== null));
    $('loop-clear').disabled = loop.from === null && loop.to === null;
    const region = $('loop-region');
    region.hidden = loop.to === null;
    if (loop.to !== null) {
      region.style.left = percentOfSong(loop.from);
      region.style.width = percentOfSong(loop.to - loop.from);
    }
  }

  function setLoop(from, to) {
    loop = { from, to };
    updateLoopButtons();
  }

  // The start of the given bar, or the end of the piece after the last one.
  const barStart = (index) => session.bars[index] ?? session.duration;

  function showProgress(phase, fraction) {
    const text = phase === 'model' ? 'Modell wird geladen' : 'Noten werden erkannt';
    $('analysis-phase').textContent = `${text}: ${Math.round(fraction * 100)}%`;
    $('analysis-progress').value = fraction;
  }

  async function recognise(file) {
    analysis?.abort();
    const controller = new AbortController();
    analysis = controller;
    setPlaying(false);
    hideResult();
    $('analysis-title').textContent = file.name;
    $('analysis-phase').textContent = 'Datei wird gelesen';
    $('analysis-progress').value = 0;
    $('analysis').hidden = false;
    try {
      return await Transcriber.transcribe(file, showProgress, controller.signal);
    } finally {
      // A newer file may have taken over the card in the meantime.
      if (analysis === controller) $('analysis').hidden = true;
    }
  }

  async function loadFile(file) {
    if (!file) return;
    $('error').textContent = '';
    try {
      const isMidi = /\.midi?$/i.test(file.name);
      const { notes, beats } = isMidi ? MidiFile.parseMidiFile(await file.arrayBuffer()) : await recognise(file);
      const title = file.name.replace(/\.[^.]+$/, '');
      songs.push({ title, notes, beats });
      $('song').add(new Option(title, String(songs.length - 1)));
      selectSong(songs.length - 1);
    } catch (error) {
      // A cancelled recognition is not a failure.
      if (error.name !== 'AbortError') $('error').textContent = `${file.name}: ${error.message}`;
    }
  }

  // The recordings are big, so a set is only fetched when it is chosen. A script tag works from disk too.
  function fetchRecordings(id) {
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = `samples/${id}.js`;
      script.addEventListener('load', () => {
        script.remove();
        const recordings = window.PIANO_SETS?.[id];
        // Once decoded, the text the audio came in is only dead weight.
        delete window.PIANO_SETS?.[id];
        if (recordings) resolve(recordings);
        else reject(new Error(`samples/${id}.js enthält keine Samples.`));
      });
      script.addEventListener('error', () => {
        script.remove();
        reject(new Error(`samples/${id}.js lässt sich nicht laden.`));
      });
      document.head.append(script);
    });
  }

  // Storage is closed in some private windows; the choice is then simply not remembered.
  function rememberedInstrument() {
    try {
      return localStorage.getItem(INSTRUMENT_KEY);
    } catch (error) {
      console.warn('Klangwahl nicht lesbar:', error);
      return null;
    }
  }

  function rememberInstrument(id) {
    try {
      localStorage.setItem(INSTRUMENT_KEY, id);
    } catch (error) {
      console.warn('Klangwahl nicht speicherbar:', error);
    }
  }

  async function chooseInstrument(instrument) {
    wantedInstrument = instrument;
    $('instrument').value = instrument.id;
    $('sound-status').textContent = `${instrument.name} wird geladen …`;
    try {
      const recordings = instrument.patch ? [] : await fetchRecordings(instrument.id);
      // Another choice may have been made while this one was on its way.
      if (wantedInstrument !== instrument || !(await synth.loadInstrument(instrument, recordings))) return;
      soundingInstrument = instrument;
      rememberInstrument(instrument.id);
      $('sound-status').textContent = `Klang: ${instrument.credit}`;
    } catch (error) {
      if (wantedInstrument !== instrument) return;
      console.error('Samples nicht lesbar:', error);
      if (soundingInstrument) {
        $('instrument').value = soundingInstrument.id;
        const failed = `${instrument.name} konnte nicht geladen werden.`;
        $('sound-status').textContent = `${failed} Klang: ${soundingInstrument.credit}`;
      } else {
        $('sound-status').textContent =
          'Einfacher Ersatzklang: Aufnahmen fehlen (siehe tools/Dockerfile.samples).';
      }
    }
  }

  function setUpInstruments() {
    for (const label of new Set(Instruments.INSTRUMENTS.map((instrument) => instrument.group))) {
      const group = document.createElement('optgroup');
      group.label = label;
      const members = Instruments.INSTRUMENTS.filter((instrument) => instrument.group === label);
      group.append(...members.map((instrument) => new Option(instrument.name, instrument.id)));
      $('instrument').append(group);
    }
    const byId = (id) => Instruments.INSTRUMENTS.find((instrument) => instrument.id === id);
    $('instrument').addEventListener('change', (event) => chooseInstrument(byId(event.target.value)));
    chooseInstrument(byId(rememberedInstrument()) ?? Instruments.INSTRUMENTS[0]);
  }

  songs.forEach((entry, index) => $('song').add(new Option(entry.title, String(index))));
  $('song').addEventListener('change', (event) => selectSong(Number(event.target.value)));
  for (const input of document.querySelectorAll('input[name="mode"], input[name="hand"]')) {
    input.addEventListener('change', newSession);
  }
  $('speed').addEventListener('input', () => setSpeed(speed()));
  $('play').addEventListener('click', togglePlay);
  $('restart').addEventListener('click', restart);
  // A and B snap to whole bars.
  $('loop-from').addEventListener('click', () => {
    const from = barStart(Practice.barIndexAt(session.bars, session.time));
    setLoop(from, loop.to !== null && loop.to > from ? loop.to : null);
  });
  $('loop-to').addEventListener('click', () => {
    const to = barStart(Practice.barIndexAt(session.bars, session.time) + 1);
    setLoop(loop.from ?? 0, to);
  });
  $('loop-clear').addEventListener('click', () => setLoop(null, null));
  $('practise-weakest').addEventListener('click', () => {
    setLoop(barStart(weakestBar), barStart(weakestBar + 2));
    restart();
  });
  $('result-close').addEventListener('click', hideResult);
  $('analysis-cancel').addEventListener('click', () => analysis?.abort());
  $('progress').addEventListener('input', (event) => {
    const time = Number(event.target.value) * session.duration;
    cue(session.bars[Practice.barIndexAt(session.bars, time)], false);
    hideResult();
  });
  $('file').addEventListener('change', (event) => {
    loadFile(event.target.files[0]);
    event.target.value = '';
  });
  const showDropHint = (visible) => { $('drop-hint').hidden = !visible; };
  window.addEventListener('dragover', (event) => {
    event.preventDefault();
    showDropHint(true);
  });
  // Leaving the window reports no element being entered.
  window.addEventListener('dragleave', (event) => { if (!event.relatedTarget) showDropHint(false); });
  window.addEventListener('drop', (event) => {
    event.preventDefault();
    showDropHint(false);
    loadFile(event.dataTransfer.files[0]);
  });
  // Browsers only allow sound after a click or key press.
  window.addEventListener('pointerdown', () => synth.resume());
  window.addEventListener('keydown', () => synth.resume());
  // Give the focus back so that Space and the note keys never operate a control.
  document.addEventListener('change', (event) => event.target.blur());
  document.addEventListener('click', (event) => event.target.closest('button, input')?.blur());

  selectSong(0);
  setUpInstruments();
  requestAnimationFrame(frame);
})();
