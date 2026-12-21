using System;
using System.Collections.Generic;
using UnityEngine;

namespace Zoawu.Game
{
    /// <summary>
    /// Esc stops the game and opens it. Works with the keyboard alone and with the mouse alone. A new
    /// setting is one more row.
    /// </summary>
    public sealed class OptionsMenu : MonoBehaviour
    {
        private sealed class Row
        {
            public string Label, Value;
            /// <summary>-1 or 1 for a setting. A row without a value is a button and gets 1.</summary>
            public Action<int> Change;
        }

        private const float Width = 520f, RowHeight = 50f, Head = 84f;
        private GameSettings _settings;
        private Color _accent;
        private int _selected;
        private Vector3 _mouse;

        private int _toggledAt = -1;

        public bool Open { get; private set; }
        /// <summary>Also in the frame it closes, so that the key that closed it does nothing in the game.</summary>
        public bool HasInput => Open || Time.frameCount == _toggledAt;
        public event Action<bool> Toggled;

        public void Setup(GameSettings settings, Color accent)
        {
            _settings = settings;
            _accent = Hud.Readable(accent);
        }

        public void Toggle()
        {
            Open = !Open;
            _toggledAt = Time.frameCount;
            _selected = 0;
            Time.timeScale = Open ? 0f : 1f;
            AudioListener.pause = Open;
            Toggled?.Invoke(Open);
        }

        private List<Row> Rows()
        {
            ScreenText text = _settings.Words.text;
            List<Row> rows = new List<Row> { new Row { Label = text.resume, Change = _ => Toggle() } };
            if (_settings.Languages.Length > 1)
            {
                rows.Add(new Row { Label = text.language, Value = _settings.Words.name, Change = _settings.ChangeLanguage });
            }
            rows.Add(new Row { Label = text.subtitles, Value = _settings.SizeLabel, Change = _settings.ChangeSize });
            rows.Add(new Row { Label = text.quit, Change = _ => Application.Quit() });
            return rows;
        }

        private void Update()
        {
            if (Input.GetKeyDown(KeyCode.Escape))
            {
                Toggle();
                return;
            }
            if (!Open) return;
            List<Row> rows = Rows();
            if (Input.GetKeyDown(KeyCode.DownArrow) || Input.GetKeyDown(KeyCode.S)) _selected = (_selected + 1) % rows.Count;
            if (Input.GetKeyDown(KeyCode.UpArrow) || Input.GetKeyDown(KeyCode.W)) _selected = (_selected + rows.Count - 1) % rows.Count;
            Row row = rows[_selected];
            bool back = Input.GetKeyDown(KeyCode.LeftArrow) || Input.GetKeyDown(KeyCode.A);
            bool next = Input.GetKeyDown(KeyCode.RightArrow) || Input.GetKeyDown(KeyCode.D);
            bool press = Input.GetKeyDown(KeyCode.Return) || Input.GetKeyDown(KeyCode.Space);
            if (press || (row.Value != null && (back || next))) row.Change(back ? -1 : 1);
        }

        private void OnGUI()
        {
            if (!Open) return;
            Vector2 screen = Hud.Begin();
            Hud.Block(new Rect(0f, 0f, screen.x, screen.y), new Color(0f, 0f, 0f, 0.45f));
            List<Row> rows = Rows();
            float height = Head + rows.Count * RowHeight + 24f;
            Rect panel = new Rect((screen.x - Width) / 2f, (screen.y - height) / 2f, Width, height);
            Hud.Panel(panel, 0.92f, 14f);
            Hud.Label(new Rect(panel.x + 32f, panel.y + 26f, Width - 64f, 36f), _settings.Words.text.options, Hud.Text(26, TextAnchor.MiddleLeft, true), Color.white);

            for (int i = 0; i < rows.Count; i++)
            {
                Row row = rows[i];
                Rect area = new Rect(panel.x + 16f, panel.y + Head + i * RowHeight, Width - 32f, RowHeight - 4f);
                // A resting mouse does not take the selection from the arrow keys.
                if (Input.mousePosition != _mouse && area.Contains(Event.current.mousePosition)) _selected = i;
                bool selected = i == _selected;
                if (selected) Hud.Block(area, new Color(1f, 1f, 1f, 0.1f), 9f);
                Hud.Label(new Rect(area.x + 16f, area.y, 220f, area.height), row.Label, Hud.Text(19, TextAnchor.MiddleLeft), selected ? Color.white : new Color(1f, 1f, 1f, 0.8f));
                if (row.Value != null)
                {
                    Rect value = new Rect(area.xMax - 236f, area.y, 220f, area.height);
                    Color color = selected ? _accent : new Color(1f, 1f, 1f, 0.8f);
                    Hud.Label(value, row.Value, Hud.Text(19, TextAnchor.MiddleCenter), color);
                    Hud.Label(value, "<", Hud.Text(19, TextAnchor.MiddleLeft, true), color);
                    Hud.Label(value, ">", Hud.Text(19, TextAnchor.MiddleRight, true), color);
                }
                if (Event.current.type == EventType.MouseDown && area.Contains(Event.current.mousePosition))
                {
                    Event.current.Use();
                    // The left half of a value goes back.
                    row.Change(row.Value != null && Event.current.mousePosition.x < area.xMax - 126f && Event.current.mousePosition.x > area.xMax - 236f ? -1 : 1);
                    break;
                }
            }
            if (Event.current.type == EventType.Repaint) _mouse = Input.mousePosition;
        }
    }
}
