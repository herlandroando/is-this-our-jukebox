export interface DialogueLine {
  text: string;
  lyric: string;
}

export type DialogueCategory =
  | "patHead"
  | "pinchCheek"
  | "adjustHeadphone"
  | "flickAhoge"
  | "annoyedWarn"
  | "poutStart"
  | "poutTap"
  | "poutRecover"
  | "drowsy"
  | "asleep"
  | "wakeUp"
  | "skipTrack"
  | "vibeCheckSkip"
  | "memberJoin"
  | "reactFire"
  | "reactHeart"
  | "reactDance"
  | "reactGuitar"
  | "reactSkull"
  | "reactParty";

export const JUKECHAN_DIALOGUE_BANK: Record<DialogueCategory, DialogueLine[]> = {
  patHead: [
    {
      text: "Hehe~ Headpats always put me in a better DJ mood! ♪✨",
      lyric: "\"Soft pats on the beat, purring like a synth~\"",
    },
    {
      text: "Careful not to mess up my hair—okay, actually, keep going! 💜🎧",
      lyric: "\"Headpats charged the jukebox battery to 100%!\"",
    },
    {
      text: "Aw, thanks! Want me to queue up something fun for the room? 🌸♪",
      lyric: "\"Warm melody right on top of my head~\"",
    },
  ],
  pinchCheek: [
    {
      text: "Hey! Don't pinch my cheeks, they're not made of taffy! >_<💢",
      lyric: "\"Stretchy mochi cheeks on the turntable!\"",
    },
    {
      text: "W-wait! My cheeks aren't DJ fader knobs, you know! 😳💖",
      lyric: "\"Blushing frequencies overloading!\"",
    },
    {
      text: "Okay, okay, just one quick pinch—promise! 🥺🌸",
      lyric: "\"Pinch the beat, not the DJ!\"",
    },
  ],
  adjustHeadphone: [
    {
      text: "Checking left and right channels... nice, the bass and treble sound crisp! 🎧⚡",
      lyric: "\"Crystal clear stereo locked in!\"",
    },
    {
      text: "My earcups glow with the mood of whatever track is playing—pretty cool, right? ✨🎧",
      lyric: "\"Monitoring the room's heartbeat in Hi-Fi~\"",
    },
    {
      text: "Hands off the headphones! That's where all my DJ power comes from! 🔥🎵",
      lyric: "\"Plugged straight into the soul of the music!\"",
    },
  ],
  flickAhoge: [
    {
      text: "Kyaa! Watch out, that's my music antenna! ⚡😳",
      lyric: "\"Boing! Antenna frequency destabilized!\"",
    },
    {
      text: "Boing~! You almost knocked the jukebox off-station! 📡♪",
      lyric: "\"Ahoge resonance bouncing at 440Hz!\"",
    },
    {
      text: "Whoa, easy! That little music-note strand is super sensitive! >w<✨",
      lyric: "\"Springy note on top of the crown!\"",
    },
  ],
  annoyedWarn: [
    {
      text: "Hey, why do you keep poking me?! I'm trying to focus on the mix! 😠💢",
      lyric: "\"Warning: DJ patience meter dropping fast!\"",
    },
    {
      text: "Hold on a sec, those fingers are faster than drum & bass! >_<⚡",
      lyric: "\"Too many taps on the deck!\"",
    },
  ],
  poutStart: [
    {
      text: "Hmph!! You poked me way too much—I'm officially sulking for five seconds! 😤💢",
      lyric: "\"DJ Juke-chan has entered sulking mode...\"",
    },
    {
      text: "Nope, not talking to you! You guys are way too mischievous! 😤",
      lyric: "\"Crossed arms, puffed cheeks, no requests!\"",
    },
  ],
  poutTap: [
    {
      text: "Hmph! Still pouting! No poking allowed! 😤💢",
      lyric: "\"Sulking timer extended...\"",
    },
    {
      text: "Not listening, not listening~ Bribe me with a good song first! 😤🎧",
      lyric: "\"Still pouting at the crowd!\"",
    },
  ],
  poutRecover: [
    {
      text: "*Sigh*... alright, I forgive you! I can't stay mad at this room for long. 😊💜",
      lyric: "\"Back on the decks with a smile~\"",
    },
    {
      text: "Okay, pouting's over! Let's get back to the music~ 🎧✨",
      lyric: "\"Harmony restored in the booth!\"",
    },
  ],
  drowsy: [
    {
      text: "*Yawn*~ It's a little quiet in here... my eyelids are getting heavy. 😪🌙",
      lyric: "\"Slowing down to 40 BPM...\"",
    },
    {
      text: "Getting a bit sleepy... wake me up if you queue a track, okay? ☕💤",
      lyric: "\"Eyelids drifting like a fade-out...\"",
    },
  ],
  asleep: [
    {
      text: "Zzz... mmm... just one more song... zzz... 💤🌙",
      lyric: "\"Dreaming in soft synth waves... zzz...\"",
    },
  ],
  wakeUp: [
    {
      text: "Whoa?! I-I wasn't sleeping! Just resting my eyes and feeling the bass! 😳⚡",
      lyric: "\"Sudden drop woke the DJ up!\"",
    },
    {
      text: "O-oh, are we rolling?! Copy that! DJ Juke-chan is 100% wide awake! 🎧✨",
      lyric: "\"Wide awake and back on stage!\"",
    },
  ],
  skipTrack: [
    {
      text: "Whoa, skipped right past that one! Alright, onto the next track! ⏭️😳",
      lyric: "\"Scratching the vinyl to the next track!\"",
    },
    {
      text: "Zzzrt! Switching records—jumping straight to the next song, everyone! 🎧⚡",
      lyric: "\"Fast-forward across the playlist!\"",
    },
  ],
  vibeCheckSkip: [
    {
      text: "Crowd Vibe Check! Ruangan pengen ganti suasana, lanjut ke lagu berikutnya~ ⏭️✨",
      lyric: "\"Fresh vibe spin for the whole room!\"",
    },
    {
      text: "Ganti frekuensi dulu ya~ Juke-chan putar vibe baru biar makin seru! 🎧🔄",
      lyric: "\"Tuning the booth to match the crowd's mood!\"",
    },
    {
      text: "Mood ruangan berubah! Langsung meluncur ke track berikutnya, tetap santai~ ✨🎵",
      lyric: "\"Smooth transition to the next groove~\"",
    },
  ],
  memberJoin: [
    {
      text: "Hey {name}! Welcome to the jukebox—feel free to queue a track or vote! 👋✨",
      lyric: "\"A new listener stepped onto the dancefloor!\"",
    },
    {
      text: "Welcome in, {name}! The booth is warmed up and ready for your picks! 🎉🎧",
      lyric: "\"More friends, louder vibes!\"",
    },
  ],
  reactFire: [
    {
      text: "Whoa, it's heating up in here!! Someone pass me a fan! 🔥🥵",
      lyric: "\"Stage temperature rising off the charts!\"",
    },
  ],
  reactHeart: [
    {
      text: "Aww~ So much love in the room! Sending a big heart right back! 💖🫶",
      lyric: "\"Heart-hands locked onto your frequency~\"",
    },
  ],
  reactDance: [
    {
      text: "Yes! Keep moving to the groove—don't stop now! 💃🎶",
      lyric: "\"Grooving side to side under the neon!\"",
    },
  ],
  reactGuitar: [
    {
      text: "Shred it!! Time for an air-guitar solo in the middle of the room! 🎸⚡",
      lyric: "\"Shredding invisible strings on stage!\"",
    },
  ],
  reactSkull: [
    {
      text: "Whoa—that drop hit so hard I'm seeing stars! 💀🌀",
      lyric: "\"Bass hit so hard my eyes went spiral!\"",
    },
  ],
  reactParty: [
    {
      text: "Woohoo!! Big cheers for tonight's impeccable music taste! 🎉👏",
      lyric: "\"Confetti and applause filling the booth!\"",
    },
  ],
};

const recentIndices: Partial<Record<DialogueCategory, number>> = {};

export function pickDialogue(
  category: DialogueCategory,
  vars?: Record<string, string>
): DialogueLine {
  const list = JUKECHAN_DIALOGUE_BANK[category];
  if (!list || list.length === 0) {
    return { text: "Let's vibe together! 🎧✨", lyric: "\"Music never stops~\"" };
  }
  let idx = Math.floor(Math.random() * list.length);
  if (list.length > 1 && recentIndices[category] === idx) {
    idx = (idx + 1) % list.length;
  }
  recentIndices[category] = idx;
  const chosen = list[idx];

  let text = chosen.text;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      text = text.replace(`{${k}}`, v);
    }
  }
  return { text, lyric: chosen.lyric };
}
