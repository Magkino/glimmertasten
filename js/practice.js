// The practice rules, free of DOM and audio so they can be tested.
// Note and beat times are song seconds; the playback rate turns them into real time.
(function (root) {
  'use strict';

  const HIT_WINDOW = 0.25; // how far off a key press may be and still count
  const PERFECT_WINDOW = 0.06;
  const GOOD_WINDOW = 0.13;
  const LEAD_IN = 2;
  const SCORES = { perfect: 1, good: 0.8, early: 0.5, late: 0.5, missed: 0 };
  const MIN_SPEED = 0.25;
  const MAX_SPEED = 1.25;
  const EPSILON = 1e-6;

  function gradeFor(offset) {
    if (Math.abs(offset) <= PERFECT_WINDOW) return 'perfect';
    if (Math.abs(offset) <= GOOD_WINDOW) return 'good';
    return offset < 0 ? 'early' : 'late';
  }

  const barStarts = (beats) => beats.filter((b) => b.beat === 0).map((b) => b.time);

  // Index of the bar that contains the given time.
  function barIndexAt(bars, time) {
    let index = 0;
    while (index + 1 < bars.length && bars[index + 1] <= time + EPSILON) index++;
    return index;
  }

  // One bar of metronome beats leading up to `target`, in the meter and tempo found there.
  function countInBeats(beats, target) {
    const next = beats.find((b) => b.time >= target - EPSILON) ?? beats[beats.length - 1];
    const bar = beats.filter((b) => b.bar === next.bar);
    const beatLength = bar.length > 1 ? bar[1].time - bar[0].time : 0.5;
    return bar.map((_, i) => ({ time: target - (bar.length - i) * beatLength, beat: i }));
  }

  // The tempo trainer: faster after a clean run, slower after a rough one.
  function nextSpeed(speed, { total, wrong, accuracy }) {
    let step = 0;
    if (total > 0 && accuracy >= 0.85 && wrong <= total * 0.1) step = 0.05;
    else if (total > 0 && accuracy < 0.6) step = -0.05;
    return Math.round(Math.min(MAX_SPEED, Math.max(MIN_SPEED, speed + step)) * 100) / 100;
  }

  // modes: 'listen' (app plays), 'wait' (song pauses until the right keys), 'play' (keep the beat)
  function createSession(notes, { mode, hand, beats }) {
    const isMine = (note) => mode !== 'listen' && (hand === 'both' || note.hand === hand);
    // A transcribed note can keep sounding (`ring`) after its key is released (`duration`).
    const silentAt = (note) => note.start + (note.ring ?? note.duration);
    const duration = notes.reduce((end, n) => Math.max(end, silentAt(n)), 0);
    const bars = barStarts(beats);

    let time = -LEAD_IN;
    let waiting = false;
    let wrong = 0;
    let combo = 0;
    // Per note: 'auto', 'pending', 'hit', 'missed' or 'skipped' (before the point we jumped to).
    let states = [];
    // Per note: null or { grade, offset } once the player has hit or missed it.
    let results = [];
    let nextAuto = 0;
    let sounding = new Set();

    // With `keep`, what was played before `target` stays in the score (resuming after a pause).
    function seek(target, lead = 0, keep = false) {
      time = target - lead;
      waiting = false;
      if (!keep) wrong = 0;
      combo = 0;
      results = notes.map((n, i) => (keep && n.start < target - EPSILON ? results[i] : null));
      states = notes.map((n) => {
        if (n.start < target - EPSILON) return 'skipped';
        return isMine(n) ? 'pending' : 'auto';
      });
      nextAuto = notes.findIndex((n) => n.start >= target - EPSILON);
      if (nextAuto === -1) nextAuto = notes.length;
      sounding = new Set();
    }

    function restart(lead = LEAD_IN) {
      seek(0, lead);
    }

    // Returns the auto-played notes that started or ended and the notes just missed.
    function advance(dt, rate = 1) {
      let target = time + dt;
      waiting = false;
      if (mode === 'wait') {
        const index = states.indexOf('pending');
        if (index !== -1 && target >= notes[index].start) {
          target = notes[index].start;
          waiting = true;
        }
      }
      time = target;

      const missed = [];
      if (mode === 'play') {
        notes.forEach((n, i) => {
          if (states[i] === 'pending' && time > n.start + HIT_WINDOW * rate) {
            states[i] = 'missed';
            results[i] = { grade: 'missed', offset: null };
            combo = 0;
            missed.push(n);
          }
        });
      }

      const started = [];
      while (nextAuto < notes.length && notes[nextAuto].start <= time) {
        if (states[nextAuto] === 'auto') {
          sounding.add(notes[nextAuto]);
          started.push(notes[nextAuto]);
        }
        nextAuto++;
      }
      const ended = [];
      for (const note of sounding) {
        if (silentAt(note) <= time) {
          sounding.delete(note);
          ended.push(note);
        }
      }
      return { started, ended, missed };
    }

    // `at` is the song time of the key press. Returns null for a wrong key.
    function press(midi, at = time, rate = 1) {
      if (mode === 'listen') return null;
      let best = -1;
      notes.forEach((n, i) => {
        if (states[i] !== 'pending' || n.midi !== midi) return;
        const early = n.start - at;
        const inWindow = mode === 'wait'
          ? early <= HIT_WINDOW
          : Math.abs(early) <= HIT_WINDOW * rate + EPSILON;
        if (inWindow && (best === -1 || Math.abs(early) < Math.abs(notes[best].start - at))) best = i;
      });
      if (best === -1) {
        wrong++;
        combo = 0;
        return null;
      }
      // Waiting mode has no timing to judge.
      const offset = mode === 'play' ? (at - notes[best].start) / rate : null;
      const grade = offset === null ? 'perfect' : gradeFor(offset);
      states[best] = 'hit';
      results[best] = { grade, offset };
      combo++;
      return { note: notes[best], grade, offset };
    }

    // Score of the notes starting before `until`; those still open count as missed.
    function summary(until = Infinity) {
      const counts = { perfect: 0, good: 0, early: 0, late: 0, missed: 0 };
      const offsets = [];
      const barScores = new Map();
      let total = 0;
      let score = 0;
      notes.forEach((n, i) => {
        if (n.start >= until - EPSILON) return;
        const result = results[i] ?? (states[i] === 'pending' ? { grade: 'missed', offset: null } : null);
        if (!result) return;
        total++;
        counts[result.grade]++;
        score += SCORES[result.grade];
        if (result.offset !== null) offsets.push(result.offset);
        const bar = barIndexAt(bars, n.start);
        if (!barScores.has(bar)) barScores.set(bar, []);
        barScores.get(bar).push(SCORES[result.grade]);
      });

      let weakestBar = null;
      let weakestScore = 0.8;
      for (const [bar, scores] of barScores) {
        const average = scores.reduce((a, b) => a + b, 0) / scores.length;
        if (average < weakestScore) {
          weakestBar = bar;
          weakestScore = average;
        }
      }
      return {
        ...counts,
        total,
        wrong,
        accuracy: total ? score / total : 0,
        meanOffset: offsets.length ? offsets.reduce((a, b) => a + b, 0) / offsets.length : null,
        weakestBar,
      };
    }

    // Keys the player has to press right now.
    function dueNotes() {
      return notes.filter((n, i) => states[i] === 'pending' && n.start <= time + 0.02);
    }

    restart();

    return {
      advance,
      press,
      seek,
      restart,
      summary,
      dueNotes,
      noteState: (index) => states[index],
      get time() { return time; },
      get waiting() { return waiting; },
      get combo() { return combo; },
      // The keys held down right now.
      get sounding() { return [...sounding].filter((n) => time < n.start + n.duration); },
      get finished() { return time > duration + 1; },
      duration,
      bars,
    };
  }

  const api = { createSession, barStarts, barIndexAt, countInBeats, nextSpeed, HIT_WINDOW, LEAD_IN };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Practice = api;
})(this);
