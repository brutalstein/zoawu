import { LANGUAGE_NAMES, type Language } from "@zoawu/contracts";
import type { Cue } from "../script/subtitles.js";

/** Menus and hints of the game itself. The field names are those of `ScreenText` in RoomGame.cs. */
export const SCREEN_TEXT = {
  en: {
    goals: "Goals",
    time_left: "Time left",
    skip: "Press Space to skip",
    locked: "The door is locked. Finish the goals first.",
    open_door: "Open the door",
    unlocked: "The exit door can be opened now.",
    leave: "Go through the door.",
    time_up: "Time is up. Press R to try again.",
    again: "Press R to play again or Esc for options",
    options: "Options",
    options_hint: "Esc: options",
    resume: "Continue",
    quit: "Quit the game",
    language: "Language",
    subtitles: "Subtitles",
    size_off: "Off",
    size_small: "Small",
    size_medium: "Medium",
    size_large: "Large",
  },
  tr: {
    goals: "Hedefler",
    time_left: "Kalan süre",
    skip: "Geçmek için Boşluk tuşuna bas",
    locked: "Kapı kilitli. Önce hedefleri tamamla.",
    open_door: "Kapıyı aç",
    unlocked: "Çıkış kapısı artık açılabilir.",
    leave: "Kapıdan geç.",
    time_up: "Süre doldu. Yeniden denemek için R tuşuna bas.",
    again: "Yeniden oynamak için R, seçenekler için Esc",
    options: "Seçenekler",
    options_hint: "Esc: seçenekler",
    resume: "Devam et",
    quit: "Oyundan çık",
    language: "Dil",
    subtitles: "Altyazı",
    size_off: "Kapalı",
    size_small: "Küçük",
    size_medium: "Orta",
    size_large: "Büyük",
  },
} satisfies Record<Language, Record<string, string>>;

/** One language of the game: `Assets/Zoawu/Resources/Words/<language>.json`, read by RoomGame.cs. */
export interface WordFile {
  language: Language;
  name: string;
  /** The language the game starts in. */
  main: boolean;
  text: (typeof SCREEN_TEXT)["en"];
  goals: Array<{ id: string; text: string }>;
  scenes: Array<{ id: string; cues: Array<Cue & { line: string; speaker: string }> }>;
}

export const wordFile = (
  language: Language,
  main: boolean,
  goals: WordFile["goals"],
  scenes: WordFile["scenes"],
): WordFile => ({ language, name: LANGUAGE_NAMES[language], main, text: SCREEN_TEXT[language], goals, scenes });
