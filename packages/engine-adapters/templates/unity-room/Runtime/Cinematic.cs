using UnityEngine;
using UnityEngine.Playables;

namespace Zoawu.Game
{
    /// <summary>One scene of the script as one take. ZoawuBuildRunner makes it from the camera department's path.</summary>
    public sealed class Cinematic : MonoBehaviour
    {
        /// <summary>Its name in the word files: `intro` or `ending`.</summary>
        public string scene;
        public PlayableDirector director;
        public Lens lens;
        /// <summary>When the build proof photographs each shot, and the file it writes.</summary>
        public float[] shotMarks = new float[0];
        public string[] shotFrames = new string[0];

        public float Length => (float)director.duration;
        /// <summary>Stays at the length once the scene is over: the director holds its last picture.</summary>
        public float Seconds => Mathf.Min((float)director.time, Length);

        /// <summary>Puts the lens in its first place now, not one picture late.</summary>
        public void Show()
        {
            director.time = 0;
            director.Evaluate();
        }

        public void Play()
        {
            Show();
            director.Play();
        }
    }
}
