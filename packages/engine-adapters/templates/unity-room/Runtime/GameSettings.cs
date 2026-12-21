using System;
using System.Linq;
using UnityEngine;

namespace Zoawu.Game
{
    /// <summary>What the player chose: the language and how subtitles look. Kept between sessions.</summary>
    public sealed class GameSettings
    {
        /// <summary>Text height of each size on a 900 pixel high screen. The first one hides subtitles.</summary>
        public static readonly int[] SubtitleSizes = { 0, 22, 28, 38 };
        private static readonly string[] SizeNames = { "off", "small", "medium", "large" };

        public readonly Words[] Languages;
        private readonly bool _keep;
        private int _language;
        private int _size;

        public GameSettings(Words[] languages, string[] args)
        {
            Languages = languages;
            // An automatic playthrough neither reads nor changes what the player chose.
            _keep = !args.Contains("-zoawu-playthrough");
            string language = Argument(args, "-zoawu-language") ?? (_keep ? PlayerPrefs.GetString("language") : "");
            string size = Argument(args, "-zoawu-subtitles") ?? (_keep ? PlayerPrefs.GetString("subtitles") : "");
            _language = Mathf.Max(0, Array.FindIndex(languages, w => w.language == language));
            int known = Array.IndexOf(SizeNames, size);
            _size = known >= 0 ? known : 2;
        }

        public Words Words => Languages[_language];
        public int SubtitleSize => SubtitleSizes[_size];
        public string SizeId => SizeNames[_size];

        public string SizeLabel
        {
            get
            {
                ScreenText text = Words.text;
                return new[] { text.size_off, text.size_small, text.size_medium, text.size_large }[_size];
            }
        }

        public void ChangeLanguage(int step) => _language = Save("language", _language, step, Languages.Length, i => Languages[i].language);

        public void ChangeSize(int step) => _size = Save("subtitles", _size, step, SizeNames.Length, i => SizeNames[i]);

        private int Save(string key, int index, int step, int count, Func<int, string> valueOf)
        {
            int next = (index + step + count) % count;
            if (_keep)
            {
                PlayerPrefs.SetString(key, valueOf(next));
                PlayerPrefs.Save();
            }
            return next;
        }

        public static string Argument(string[] args, string name)
        {
            int at = Array.IndexOf(args, name);
            return at >= 0 && at + 1 < args.Length ? args[at + 1] : null;
        }
    }
}
