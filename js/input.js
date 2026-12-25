// MIDI keyboard and computer keyboard, both reduced to noteOn / noteOff / sustain.
(function (root) {
  'use strict';

  // Physical key positions (KeyboardEvent.code), labelled for a German QWERTZ keyboard.
  // Two piano rows: the bottom row starts at C, the top row one octave higher.
  const LOWER_ROW = ['KeyZ', 'KeyS', 'KeyX', 'KeyD', 'KeyC', 'KeyV', 'KeyG', 'KeyB', 'KeyH', 'KeyN', 'KeyJ',
    'KeyM', 'Comma', 'KeyL', 'Period', 'Semicolon', 'Slash'];
  const UPPER_ROW = ['KeyQ', 'Digit2', 'KeyW', 'Digit3', 'KeyE', 'KeyR', 'Digit5', 'KeyT', 'Digit6', 'KeyY',
    'Digit7', 'KeyU', 'KeyI', 'Digit9', 'KeyO', 'Digit0', 'KeyP', 'BracketLeft', 'Equal', 'BracketRight'];
  const DEFAULT_BASE = 48; // C3
  const MIN_BASE = 24;
  const MAX_BASE = 72;

  // Keys whose German label differs from their code name.
  const GERMAN_LABELS = {
    KeyZ: 'Y', KeyY: 'Z', Comma: ',', Period: '.', Semicolon: 'Ö', Slash: '-',
    BracketLeft: 'Ü', BracketRight: '+', Equal: '´',
  };

  function offsetOfCode(code) {
    const lower = LOWER_ROW.indexOf(code);
    if (lower !== -1) return lower;
    const upper = UPPER_ROW.indexOf(code);
    return upper === -1 ? null : upper + 12;
  }

  // The character to show on a piano key. Where both rows reach a key, the hand decides.
  function labelFor(midi, hand, base) {
    const offset = midi - base;
    const lower = LOWER_ROW[offset];
    const upper = UPPER_ROW[offset - 12];
    const code = hand === 'left' ? lower || upper : upper || lower;
    if (!code) return '';
    return GERMAN_LABELS[code] ?? code.replace(/^(Key|Digit)/, '');
  }

  function decodeMidiMessage([status, data1, data2]) {
    const kind = status & 0xf0;
    if (kind === 0x90 && data2 > 0) return { type: 'on', midi: data1, velocity: data2 / 127 };
    if (kind === 0x80 || kind === 0x90) return { type: 'off', midi: data1 };
    if (kind === 0xb0 && data1 === 64) return { type: 'sustain', down: data2 >= 64 };
    return null;
  }

  async function connectMidi(handlers, onStatus) {
    if (!navigator.requestMIDIAccess) {
      onStatus([], 'Dieser Browser kann kein MIDI. Bitte Chrome verwenden.');
      return;
    }
    let access;
    try {
      access = await navigator.requestMIDIAccess();
    } catch (error) {
      onStatus([], `MIDI-Zugriff nicht möglich: ${error.message}`);
      return;
    }
    const onMessage = (event) => {
      const message = decodeMidiMessage(event.data);
      if (!message) return;
      if (message.type === 'on') handlers.noteOn(message.midi, message.velocity, event.timeStamp);
      else if (message.type === 'off') handlers.noteOff(message.midi);
      else handlers.sustain(message.down);
    };
    const attach = () => {
      const names = [];
      for (const input of access.inputs.values()) {
        if (input.state !== 'connected') continue;
        input.onmidimessage = onMessage;
        names.push(input.name);
      }
      onStatus(names, null);
    };
    access.onstatechange = attach;
    attach();
  }

  function connectComputerKeyboard(handlers, commands) {
    let base = DEFAULT_BASE;
    const held = new Map(); // code -> midi, so an octave shift cannot strand a note

    const release = (code) => {
      const midi = held.get(code);
      if (midi === undefined) return;
      held.delete(code);
      if (![...held.values()].includes(midi)) handlers.noteOff(midi);
    };

    window.addEventListener('keydown', (event) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.code === 'Space' || event.code === 'Enter') {
        // A button or field reached with Tab keeps its normal keyboard behaviour.
        if (event.target !== document.body) return;
        event.preventDefault();
        if (!event.repeat) (event.code === 'Space' ? commands.togglePlay : commands.restart)();
        return;
      }
      if (event.code === 'ArrowLeft' || event.code === 'ArrowRight') {
        if (event.target !== document.body) return;
        event.preventDefault();
        const step = event.code === 'ArrowLeft' ? -12 : 12;
        base = Math.min(MAX_BASE, Math.max(MIN_BASE, base + step));
        return;
      }
      const offset = offsetOfCode(event.code);
      if (offset === null) return;
      event.preventDefault();
      if (event.repeat) return;
      held.set(event.code, base + offset);
      handlers.noteOn(base + offset, 0.65, event.timeStamp);
    });
    window.addEventListener('keyup', (event) => release(event.code));
    // macOS swallows keyup events while Cmd is held or the window loses focus.
    const releaseAll = () => [...held.keys()].forEach(release);
    window.addEventListener('blur', releaseAll);
    window.addEventListener('keyup', (event) => { if (event.key === 'Meta') releaseAll(); });

    return { get base() { return base; } };
  }

  const api = { connectMidi, connectComputerKeyboard, decodeMidiMessage, offsetOfCode, labelFor };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Input = api;
})(this);
