/** Plain-English explanations of producer terms, shown as tooltips. */
export const GLOSSARY: Record<string, { term: string; text: string }> = {
  stem: {
    term: 'Stem',
    text: 'One layer of the song on its own: just the drums, just the bass, just the vocals, or everything else (the melody). Great for remixing or sampling one part without the rest.',
  },
  oneshot: {
    term: 'One-shot',
    text: 'A single hit or sound, like one kick drum or one clap. You trigger it once per note, usually from a pad or a drum sequencer.',
  },
  loop: {
    term: 'Loop',
    text: 'A short section (1, 2, 4 or 8 bars) cut exactly on the beat so it repeats seamlessly. Drop it in your beat and it plays over and over in time.',
  },
  bpm: {
    term: 'BPM',
    text: 'Beats per minute: the speed of the song. Set your project to the same BPM and the loops will line up with your drums.',
  },
  key: {
    term: 'Key',
    text: 'The set of notes the song is built on, e.g. "A minor". Samples in the same key (or a related one) sound good together; clashing keys sound off.',
  },
  timesig: {
    term: 'Time signature',
    text: 'How many beats make up one bar. Almost all hip-hop, pop and dance music is 4/4 (four beats per bar). 3/4 is a waltz feel.',
  },
  kick: { term: 'Kick', text: 'The low "boom" drum, played with a foot pedal. It anchors the beat.' },
  snare: { term: 'Snare', text: 'The sharp "crack" drum, usually on beats 2 and 4.' },
  clap: { term: 'Clap', text: 'A hand-clap sound, often layered with or used instead of the snare.' },
  hat: {
    term: 'Closed hat',
    text: 'Closed hi-hat: two small cymbals held shut, giving a short "tick". Keeps time between kicks and snares.',
  },
  openhat: {
    term: 'Open hat',
    text: 'Open hi-hat: the same cymbals held apart, so the sound rings out longer ("tssss"). Often used on the off-beat.',
  },
  cymbal: { term: 'Cymbal', text: 'Crash and ride cymbals: big, bright, long-ringing metal sounds that mark sections.' },
  perc: { term: 'Percussion', text: 'Everything else you hit: shakers, tambourines, congas, rimshots, cowbells, woodblocks.' },
  '808': {
    term: '808',
    text: 'A deep, sustained bass note (named after the Roland TR-808 drum machine). Play it at different pitches to make a bassline.',
  },
  chop: {
    term: 'Vocal chop',
    text: 'A tiny slice of a vocal, often one syllable, that you play like an instrument from pads or a keyboard.',
  },
  melody: { term: 'Melodic sample', text: 'A short musical phrase or chord from the melody instruments, labeled with its key.' },
  fx: { term: 'FX', text: 'Sound effects and textures: risers, noise sweeps, ambience, vinyl crackle, intros and outros.' },
  samplerate: {
    term: 'Sample rate',
    text: '44.1 kHz is CD quality and works everywhere. Pick 48 kHz only if your project or video work uses it.',
  },
  bitdepth: {
    term: 'Bit depth',
    text: '24-bit keeps more detail and headroom, which is better for editing. 16-bit makes smaller files (CD format).',
  },
  separation: {
    term: 'Stem separation',
    text: 'An AI model (Demucs) listens to the full song and pulls it apart into drums, bass, vocals and melody.',
  },
  pick: {
    term: 'Pick',
    text: 'A section you chose yourself in the editor, from the full song or a stem. Saved in the Picks folder of the kit.',
  },
  trim: { term: 'Trim', text: 'Cut off the start or end of a sound. Drag the two handles on the waveform to choose what to keep.' },
  normalize: { term: 'Normalize', text: 'Turns the sound up (or down) so its loudest moment sits just under the maximum. Makes quiet picks usable.' },
  fade: { term: 'Fade', text: 'A smooth volume ramp at the start (fade in) or end (fade out). Short fades stop clicks; long ones make swells.' },
  semitone: { term: 'Semitone', text: 'One step on a piano (one key, black or white). 12 semitones is a full octave.' },
  timestretch: {
    term: 'Time-stretch',
    text: 'Speeds a sound up or slows it down to fit another tempo, without changing its pitch.',
  },
  snap: { term: 'Snap to beat', text: 'Your selection jumps to the nearest beat, so loops you pick start and end in time.' },
  chordstab: {
    term: 'Chord stab',
    text: 'A short hit of a whole chord. Play it at different pitches (Edit > Pitch) to build your own chord progression.',
  },
  riser: {
    term: 'Riser',
    text: 'A sound that builds up tension and lands on the next bar, like a swell into a drop or chorus. A downlifter does the opposite.',
  },
  texture: {
    term: 'Texture',
    text: 'A soft background sound (room noise, a smeared chord) to lay under a beat so it feels less empty.',
  },
  flip: {
    term: 'Flip',
    text: 'Turning a sample into something new: changing its pitch, speed, order or direction until it becomes your own idea.',
  },
}
