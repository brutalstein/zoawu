using System;
using System.Linq;
using UnityEngine;

namespace Zoawu.Game
{
    /// <summary>One subtitle, as the pipeline's subtitles step writes it.</summary>
    [Serializable]
    public sealed class Cue
    {
        public string line, speaker, text;
        public float at_s, length_s;
        public float End => at_s + length_s;
    }

    [Serializable]
    public sealed class SpokenScene
    {
        public string id;
        public Cue[] cues;
    }

    [Serializable]
    public sealed class GoalName
    {
        public string id, text;
    }

    [Serializable]
    public sealed class ScreenText
    {
        public string goals, time_left, skip, locked, open_door, unlocked, leave, time_up, again;
        public string options, options_hint, resume, quit, language, subtitles;
        public string size_off, size_small, size_medium, size_large;
    }

    /// <summary>
    /// Every word of the game in one language, from Resources/Words. All languages share the timing
    /// sheet, so the language can change in the middle of a sentence.
    /// </summary>
    [Serializable]
    public sealed class Words
    {
        public string language, name;
        public bool main;
        public ScreenText text;
        public GoalName[] goals;
        public SpokenScene[] scenes;

        /// <summary>The language the game was written in comes first.</summary>
        public static Words[] LoadAll()
        {
            Words[] all = Resources.LoadAll<TextAsset>("Words")
                .Select(file => JsonUtility.FromJson<Words>(file.text))
                .OrderByDescending(w => w.main)
                .ThenBy(w => w.language, StringComparer.Ordinal)
                .ToArray();
            if (all.Length == 0) throw new InvalidOperationException("The game has no words. Resources/Words is empty.");
            return all;
        }

        public string Goal(string id) => goals.FirstOrDefault(g => g.id == id)?.text ?? id;

        public Cue[] Cues(string scene) => scenes.FirstOrDefault(s => s.id == scene)?.cues ?? new Cue[0];
    }
}
