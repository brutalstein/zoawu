using System;
using System.Collections.Generic;
using System.Linq;
using UnityEngine;

namespace Zoawu.Game
{
    /// <summary>
    /// Plays the scenes of the script as subtitles, one after the other, and keeps a record of what was
    /// on screen when. The build proof compares that record with the timing sheet.
    /// </summary>
    public sealed class Dialogue : MonoBehaviour
    {
        /// <summary>One subtitle as it was really shown. Times count from the start of its scene.</summary>
        [Serializable]
        public sealed class Shown
        {
            public string scene, line, speaker, text;
            public float due_s, shown_s, left_s;
            /// <summary>It was drawn, in at most two rows and inside the screen.</summary>
            public bool fits;
        }

        [Serializable]
        public sealed class Record
        {
            public string language, size;
            public List<Shown> shown = new List<Shown>();
            /// <summary>Scenes that something more important ended early.</summary>
            public List<string> cut = new List<string>();
        }

        private readonly struct Request
        {
            public readonly string Scene;
            public readonly Func<float> Clock;
            public Request(string scene, Func<float> clock) => (Scene, Clock) = (scene, clock);
        }

        private readonly Queue<Request> _waiting = new Queue<Request>();
        private readonly Record _record = new Record();
        private GameSettings _settings;
        private Color _nameColor;
        private Request _now;
        private float _startedAt;
        private Shown _onScreen;

        public bool Busy => _now.Scene != null || _waiting.Count > 0;

        public void Setup(GameSettings settings, Color nameColor)
        {
            _settings = settings;
            _nameColor = Hud.Readable(nameColor);
        }

        /// <summary>
        /// Starts a scene when the one before it has finished, so no sentence is lost. The clock is the
        /// timeline a scene belongs to; without one it runs from its first frame.
        /// </summary>
        public void Play(string scene, Func<float> clock = null)
        {
            if (_settings.Words.Cues(scene).Length == 0) return;
            _waiting.Enqueue(new Request(scene, clock));
            if (_now.Scene == null) Next();
        }

        /// <summary>Ends what is being said and forgets what was waiting.</summary>
        public void Cut()
        {
            if (_now.Scene != null) _record.cut.Add(_now.Scene);
            _record.cut.AddRange(_waiting.Select(w => w.Scene));
            _waiting.Clear();
            Show(null, 0f);
            _now = default;
        }

        public string RecordAsJson()
        {
            _record.language = _settings.Words.language;
            _record.size = _settings.SizeId;
            return JsonUtility.ToJson(_record, true);
        }

        private void Next()
        {
            _now = _waiting.Count > 0 ? _waiting.Dequeue() : default;
            _startedAt = Time.time;
        }

        /// <summary>After RoomGame, so that a scene it starts is on screen in the same frame.</summary>
        private void LateUpdate()
        {
            if (_now.Scene == null) return;
            float t = _now.Clock?.Invoke() ?? Time.time - _startedAt;
            Cue[] cues = _settings.Words.Cues(_now.Scene);
            Show(cues.FirstOrDefault(c => t >= c.at_s && t < c.End - 0.005f), t);
            // Sums of rounded times differ in the last digits.
            if (cues.Length == 0 || t >= cues[cues.Length - 1].End - 0.005f) Next();
        }

        private void Show(Cue cue, float t)
        {
            if (cue != null && _onScreen != null && _onScreen.scene == _now.Scene && _onScreen.text == cue.text && _onScreen.due_s == cue.at_s) return;
            if (_onScreen != null) _onScreen.left_s = t;
            _onScreen = cue == null ? null : new Shown { scene = _now.Scene, line = cue.line, speaker = cue.speaker, text = cue.text, due_s = cue.at_s, shown_s = t };
            if (_onScreen != null) _record.shown.Add(_onScreen);
        }

        private void OnGUI()
        {
            if (_onScreen == null || _settings.SubtitleSize == 0 || Event.current.type != EventType.Repaint) return;
            Vector2 screen = Hud.Begin();
            int size = _settings.SubtitleSize;
            GUIStyle words = Hud.Text(size, TextAnchor.MiddleCenter);
            GUIStyle name = Hud.Text(Mathf.RoundToInt(size * 0.72f), TextAnchor.MiddleCenter, true);
            bool named = !string.IsNullOrEmpty(_onScreen.speaker);

            Vector2 text = words.CalcSize(new GUIContent(_onScreen.text));
            float nameHeight = named ? size * 1.05f : 0f;
            float width = Mathf.Max(text.x, named ? name.CalcSize(new GUIContent(_onScreen.speaker)).x : 0f) + size * 1.6f;
            float height = text.y + nameHeight + size * 0.8f;
            Rect panel = new Rect((screen.x - width) / 2f, screen.y - 48f - height, width, height);
            Hud.Panel(panel, 0.72f);
            float y = panel.y + size * 0.4f;
            if (named) Hud.Label(new Rect(panel.x, y, width, nameHeight), _onScreen.speaker, name, _nameColor);
            Hud.Label(new Rect(panel.x, y + nameHeight, width, text.y), _onScreen.text, words, Color.white);
            _onScreen.fits = panel.x >= 0f && panel.y >= 0f && _onScreen.text.Split('\n').Length <= 2;
        }
    }
}
