using UnityEngine;

namespace Zoawu.Game
{
    /// <summary>What everything drawn over the picture shares: one scale, one text style, one panel.</summary>
    public static class Hud
    {
        /// <summary>Of everything drawn from here on.</summary>
        public static float Opacity = 1f;

        /// <summary>Lays the screen out as if it were 900 pixels high, and returns its size on that scale.</summary>
        public static Vector2 Begin()
        {
            float scale = Mathf.Max(0.5f, Screen.height / 900f);
            GUI.matrix = Matrix4x4.Scale(new Vector3(scale, scale, 1f));
            return new Vector2(Screen.width / scale, Screen.height / scale);
        }

        public static GUIStyle Text(int size, TextAnchor anchor = TextAnchor.UpperLeft, bool bold = false) => new GUIStyle(GUI.skin.label)
        {
            fontSize = size,
            alignment = anchor,
            fontStyle = bold ? FontStyle.Bold : FontStyle.Normal,
            wordWrap = false,
            richText = false,
            padding = new RectOffset(0, 0, 0, 0),
            margin = new RectOffset(0, 0, 0, 0),
            normal = { textColor = Color.white }, // the skin's own is light gray
        };

        public static void Label(Rect area, string text, GUIStyle style, Color color)
        {
            GUI.color = new Color(color.r, color.g, color.b, color.a * Opacity);
            GUI.Label(area, text, style);
            GUI.color = Color.white;
        }

        public static void Panel(Rect area, float opacity = 0.66f, float radius = 8f)
        {
            GUI.DrawTexture(area, Texture2D.whiteTexture, ScaleMode.StretchToFill, true, 0f, new Color(0.02f, 0.025f, 0.03f, opacity * Opacity), 0f, radius);
        }

        public static void Block(Rect area, Color color, float radius = 0f)
        {
            GUI.DrawTexture(area, Texture2D.whiteTexture, ScaleMode.StretchToFill, true, 0f, color, 0f, radius);
        }

        /// <summary>A color of the game made light enough to read on a dark panel.</summary>
        public static Color Readable(Color color) => Color.Lerp(color, Color.white, 0.45f);
    }
}
