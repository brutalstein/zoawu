using System;
using System.Collections;
using System.Linq;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace Zoawu.Game
{
    [Serializable]
    public sealed class Goal
    {
        /// <summary>Its name in the word files, and `goal_id` is the scene that plays when it is done.</summary>
        public string id;
        public bool collect;
        public int count;
    }

    /// <summary>One object to use or pick up, and the walkable way to it from the stop before.</summary>
    [Serializable]
    public sealed class Stop
    {
        public Transform target;
        public Light marker;
        public AudioClip sound;
        public int goal;
        public Vector3[] route;
        [NonSerialized] public bool finished;
    }

    /// <summary>
    /// Runs the room: skippable intro, goals in any order, a door that opens once they are done, and
    /// the ending. Everything specific to one game is filled in by ZoawuBuildRunner from the plan.
    /// </summary>
    public sealed partial class RoomGame : MonoBehaviour
    {
        public FirstPersonController player;
        public CameraOperator view;
        public Cinematic intro;
        public Cinematic ending;
        public Transform door;
        public Transform exitZone;
        public Goal[] goals;
        public Stop[] stops;
        public Vector3[] exitRoute;
        public Color doneColor = Color.green;
        /// <summary>Marks who speaks and what is selected.</summary>
        public Color accentColor = Color.white;
        public string title;
        public float timeLimit;
        public float interactDistance = 2.8f;
        /// <summary>Loops from the start. Empty when the plan asks for silence.</summary>
        public AudioClip ambience;
        public AudioClip[] steps;
        public AudioClip goalDone, unlocked, locked, doorOpen, endingSound, timeUp, tick;

        private enum Phase { Loading, Intro, Play, Ending, TimeUp }

        /// <summary>The player has control again this long before the opening ends, while the camera arrives.</summary>
        private const float HandoverSeconds = 0.8f;
        private const float EndingSeconds = 1.2f;
        /// <summary>Kept when the room starts again, so that a second try begins with playing.</summary>
        private static bool s_introSeen;

        private Phase _phase = Phase.Loading;
        private bool _doorOpened;
        private float _timeLeft;
        private Vector3 _doorClosedPos;
        private GameSettings _settings;
        private Dialogue _dialogue;
        private OptionsMenu _options;
        private string _prompt = "";
        private AudioSource _voice;
        private float _playedSince;
        private Vector3 _lastFoot;
        private int _stepCount;

        private void Start()
        {
            QualitySettings.vSyncCount = 1;
            _doorClosedPos = door.position;
            _timeLeft = timeLimit;
            _lastFoot = player.transform.position;
            // Sounds without a place in the room come from here.
            _voice = gameObject.AddComponent<AudioSource>();
            _voice.spatialBlend = 0f;
            if (ambience != null)
            {
                AudioSource loop = gameObject.AddComponent<AudioSource>();
                loop.clip = ambience;
                loop.loop = true;
                loop.spatialBlend = 0f;
                loop.Play();
            }
            string[] args = Environment.GetCommandLineArgs();
            _settings = new GameSettings(Words.LoadAll(), args);
            _dialogue = gameObject.AddComponent<Dialogue>();
            _dialogue.Setup(_settings, accentColor);
            _options = gameObject.AddComponent<OptionsMenu>();
            _options.Setup(_settings, accentColor);
            _options.Toggled += open => player.SetControlsEnabled(!open && _phase == Phase.Play);

            StartProof(args);

            if (s_introSeen)
            {
                BeginPlay(0f);
                return;
            }
            player.SetControlsEnabled(false);
            view.Follow(intro, 0f);
            StartCoroutine(Open());
        }

        /// <summary>
        /// Holds the first picture until the game runs smoothly. The first frames take long, because
        /// everything is drawn for the first time, and the camera would jump over that time.
        /// </summary>
        private IEnumerator Open()
        {
            intro.Show();
            float began = Time.realtimeSinceStartup;
            for (int smooth = 0; smooth < 10 && Time.realtimeSinceStartup - began < 5f;)
            {
                yield return null;
                smooth = Time.unscaledDeltaTime < 0.034f ? smooth + 1 : 0;
            }
            _phase = Phase.Intro;
            intro.Play();
            _dialogue.Play("intro", () => intro.Seconds);
        }

        private ScreenText Text => _settings.Words.text;

        private bool Pressed(Transform target)
        {
            if (_autoTarget != target) return !_isProof && Input.GetKeyDown(KeyCode.E);
            _autoTarget = null;
            return true;
        }

        /// <summary>Hands the game to the player. The camera is still on its way, and nothing is cut or faded.</summary>
        private void BeginPlay(float blend)
        {
            _phase = Phase.Play;
            _playedSince = Time.time;
            s_introSeen = true;
            if (blend > 0f) view.Release(blend);
            player.SetControlsEnabled(true);
        }

        private void SkipIntro()
        {
            // The timeline runs on, because it moves nothing but the camera, and stopping it now would show.
            _dialogue.Cut();
            BeginPlay(HandoverSeconds);
        }

        private void End(Phase phase)
        {
            _phase = phase;
            _prompt = "";
            _dialogue.Cut();
            player.SetControlsEnabled(false);
        }

        private void Update()
        {
            if (_options.HasInput) return;
            if (!_isProof && Input.GetKeyDown(KeyCode.R))
            {
                Restart();
                return;
            }
            switch (_phase)
            {
                case Phase.Intro:
                    if (!_isProof && Input.GetKeyDown(KeyCode.Space)) SkipIntro();
                    else if (intro.Seconds >= intro.Length - HandoverSeconds) BeginPlay(HandoverSeconds);
                    return;
                case Phase.Play:
                    Play();
                    return;
            }
        }

        private static void Restart() => SceneManager.LoadScene(SceneManager.GetActiveScene().buildIndex);

        private void Play()
        {
            if (timeLimit > 0f)
            {
                float before = _timeLeft;
                _timeLeft -= Time.deltaTime;
                if (_timeLeft < 10f && Mathf.Ceil(before) > Mathf.Ceil(_timeLeft)) _voice.PlayOneShot(tick, 0.6f);
                if (_timeLeft <= 0f)
                {
                    _voice.PlayOneShot(timeUp);
                    End(Phase.TimeUp);
                    return;
                }
            }
            if (_doorOpened)
            {
                door.position = Vector3.MoveTowards(door.position, _doorClosedPos + Vector3.right * 1.35f, 2.2f * Time.deltaTime);
            }

            _prompt = "";
            Vector3 at = player.transform.position;
            Vector3 stride = at - _lastFoot;
            stride.y = 0f;
            if (stride.magnitude > 1.7f)
            {
                _lastFoot = at;
                _voice.PlayOneShot(steps[_stepCount++ % steps.Length], 0.35f);
            }
            float DistanceTo(Transform t) => Vector3.Distance(at, t.position);
            Stop near = stops
                .Where(s => !s.finished && (_autoTarget == null || _autoTarget == s.target) && DistanceTo(s.target) <= interactDistance)
                .OrderBy(s => DistanceTo(s.target))
                .FirstOrDefault();
            if (near != null)
            {
                _prompt = $"[E] {_settings.Words.Goal(goals[near.goal].id)}";
                if (Pressed(near.target)) Finish(near);
            }
            else if (!_doorOpened && DistanceTo(door) <= interactDistance)
            {
                bool unlocked = stops.All(s => s.finished);
                _prompt = unlocked ? $"[E] {Text.open_door}" : Text.locked;
                if (unlocked && Pressed(door))
                {
                    _doorOpened = true;
                    AudioSource.PlayClipAtPoint(doorOpen, door.position + Vector3.up);
                }
                else if (!unlocked && !_isProof && Input.GetKeyDown(KeyCode.E))
                {
                    AudioSource.PlayClipAtPoint(locked, door.position + Vector3.up);
                }
            }
            else if (_doorOpened && DistanceTo(exitZone) <= 1.2f)
            {
                End(Phase.Ending);
                s_introSeen = false; // playing again starts from the beginning
                ending.Play();
                view.Follow(ending, EndingSeconds);
                _dialogue.Play("ending", () => ending.Seconds);
                _voice.PlayOneShot(endingSound);
            }
        }

        private void Finish(Stop stop)
        {
            stop.finished = true;
            Goal goal = goals[stop.goal];
            if (goal.collect) stop.target.gameObject.SetActive(false);
            else stop.marker.color = doneColor;
            AudioSource.PlayClipAtPoint(stop.sound, stop.target.position);
            bool all = stops.All(s => s.finished);
            if (Left(stop.goal) == 0)
            {
                _dialogue.Play($"goal_{goal.id}");
                _voice.PlayOneShot(all ? unlocked : goalDone, 0.6f);
            }
        }

        private int Left(int goal) => stops.Count(s => s.goal == goal && !s.finished);

        private void OnGUI()
        {
            if (Event.current.type != EventType.Repaint) return;
            Vector2 screen = Hud.Begin();
            if (_phase == Phase.Play)
            {
                // Comes in while the camera arrives.
                Hud.Opacity = 1f - view.Share;
                DrawGoals();
                Hud.Opacity = 1f;
            }
            if (_prompt != "") DrawCentered(screen, screen.y * 0.58f, _prompt);
            if (_phase == Phase.TimeUp) DrawCentered(screen, screen.y * 0.45f, Text.time_up);
            string hint = _phase <= Phase.Intro ? Text.skip : _phase == Phase.Ending ? Text.again : Text.options_hint;
            Hud.Label(new Rect(screen.x - 380f, screen.y - 34f, 360f, 22f), hint, Hud.Text(14, TextAnchor.MiddleRight), new Color(1f, 1f, 1f, 0.7f));
        }

        /// <summary>What is left to do, and the door once nothing is.</summary>
        private void DrawGoals()
        {
            GUIStyle line = Hud.Text(17, TextAnchor.MiddleLeft);
            bool all = stops.All(s => s.finished);
            var rows = goals.Select((goal, i) =>
            {
                int done = goal.count - Left(i);
                string progress = goal.count > 1 ? $"  {done}/{goal.count}" : "";
                return (text: _settings.Words.Goal(goal.id) + progress, color: done == goal.count ? doneColor : Color.white);
            }).ToList();
            if (all) rows.Add((_doorOpened ? Text.leave : Text.unlocked, Color.white));
            if (timeLimit > 0f)
            {
                int seconds = Mathf.CeilToInt(_timeLeft);
                rows.Add(($"{Text.time_left} {seconds / 60}:{seconds % 60:00}", Color.white));
            }
            float width = Mathf.Max(260f, rows.Max(r => line.CalcSize(new GUIContent(r.text)).x)) + 40f;
            Hud.Panel(new Rect(20f, 20f, width, 58f + rows.Count * 26f));
            Hud.Label(new Rect(40f, 32f, width - 40f, 26f), title, Hud.Text(17, TextAnchor.MiddleLeft, true), Color.white);
            for (int i = 0; i < rows.Count; i++) Hud.Label(new Rect(40f, 64f + i * 26f, width - 40f, 26f), rows[i].text, line, rows[i].color);
        }

        private static void DrawCentered(Vector2 screen, float y, string text)
        {
            GUIStyle style = Hud.Text(19, TextAnchor.MiddleCenter);
            float width = style.CalcSize(new GUIContent(text)).x + 48f;
            Rect box = new Rect((screen.x - width) / 2f, y, width, 44f);
            Hud.Panel(box);
            Hud.Label(box, text, style, Color.white);
        }
    }
}
