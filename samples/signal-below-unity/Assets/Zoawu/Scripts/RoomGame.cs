using System;
using System.Collections;
using System.IO;
using System.Linq;
using UnityEngine;
using UnityEngine.Playables;
using UnityEngine.SceneManagement;

namespace Zoawu.Game
{
    [Serializable]
    public sealed class Goal
    {
        public string label;
        public string done;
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

    [Serializable]
    public sealed class ScreenText
    {
        public string goals, time_left, skip, locked, open_door, unlocked, leave, time_up, again;
    }

    /// <summary>
    /// Runs the room: skippable intro, goals in any order, a door that opens once they are done, and
    /// the ending. Everything specific to one game is filled in by ZoawuBuildRunner from the plan.
    /// </summary>
    public sealed class RoomGame : MonoBehaviour
    {
        public FirstPersonController player;
        public Camera gameplayCamera;
        public Camera cinematicCamera;
        public PlayableDirector introDirector;
        public Transform door;
        public Transform exitZone;
        public Goal[] goals;
        public Stop[] stops;
        public Vector3[] exitRoute;
        public Color doneColor = Color.green;
        public string title;
        public string intro;
        public string ending;
        public float timeLimit;
        public ScreenText text;
        public float interactDistance = 2.8f;
        /// <summary>Loops from the start. Empty when the plan asks for silence.</summary>
        public AudioClip ambience;
        public AudioClip[] steps;
        public AudioClip goalDone, unlocked, locked, doorOpen, endingSound, timeUp, tick;

        private enum Phase { Intro, Play, Ending, TimeUp }

        private Phase _phase = Phase.Intro;
        private bool _doorOpened;
        private float _timeLeft;
        private Vector3 _doorClosedPos;
        private string _subtitle;
        private string _prompt = "";
        /// <summary>Set by the playthrough in place of a key press. It still has to be in range.</summary>
        private Transform _autoTarget;
        private AudioSource _voice;
        private Vector3 _lastFoot;
        private int _stepCount;

        private void Start()
        {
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
            _subtitle = $"{intro}\n{text.skip}";
            player.SetControlsEnabled(false);
            ShowCinematicCamera(true);
            introDirector.Play();

            string[] args = Environment.GetCommandLineArgs();
            int capture = Array.IndexOf(args, "-zoawu-playthrough");
            if (capture >= 0 && capture + 1 < args.Length) StartCoroutine(PlayThrough(args[capture + 1]));
        }

        /// <summary>
        /// Build proof: walks the planned critical path with real collisions and the normal
        /// interaction code, saves frames, and exits with 0 only if the ending is reached.
        /// </summary>
        private IEnumerator PlayThrough(string directory)
        {
            Application.runInBackground = true;
            SoundRecorder recorder = FindAnyObjectByType<AudioListener>().gameObject.AddComponent<SoundRecorder>();
            yield return new WaitUntil(() => introDirector.time > 1.4 || _phase != Phase.Intro);
            yield return Capture(directory, "intro.png");
            yield return new WaitUntil(() => introDirector.time > 4.2 || _phase != Phase.Intro);
            if (_phase != Phase.Intro)
            {
                Fail("The intro did not play.");
                yield break;
            }
            yield return Capture(directory, "intro-door.png");
            BeginPlay();
            yield return new WaitForSecondsRealtime(1f);
            yield return Capture(directory, "play.png");

            foreach (Stop stop in stops)
            {
                yield return Walk(stop.route);
                yield return Use(stop.target);
                if (!stop.finished)
                {
                    Fail($"Could not finish '{goals[stop.goal].label}'.");
                    yield break;
                }
            }
            yield return Walk(exitRoute.Take(exitRoute.Length - 1).ToArray());
            yield return Use(door);
            yield return new WaitForSecondsRealtime(1.2f);
            yield return Walk(exitRoute.Skip(exitRoute.Length - 1).ToArray());
            yield return new WaitForSecondsRealtime(1f);
            yield return Capture(directory, "ending.png");
            recorder.Save(Path.Combine(directory, "playthrough.wav"));
            if (_phase == Phase.Ending) Application.Quit(0);
            else Fail(_phase == Phase.TimeUp ? "The time limit ran out." : "The exit was not reached.");
        }

        private static void Fail(string reason)
        {
            Debug.LogError($"[Zoawu] Playthrough failed: {reason}");
            Application.Quit(1);
        }

        private static IEnumerator Capture(string directory, string file)
        {
            ScreenCapture.CaptureScreenshot(Path.Combine(directory, file));
            yield return new WaitForSecondsRealtime(0.5f);
        }

        private IEnumerator Use(Transform target)
        {
            _autoTarget = target;
            for (float t = 0f; t < 1f && _autoTarget != null; t += Time.deltaTime) yield return null;
            _autoTarget = null;
        }

        /// <summary>Follows the route and gives up on a point after 6 s when something blocks the way.</summary>
        private IEnumerator Walk(Vector3[] route)
        {
            CharacterController body = player.GetComponent<CharacterController>();
            foreach (Vector3 point in route)
            {
                for (float t = 0f; t < 6f && _phase == Phase.Play; t += Time.deltaTime)
                {
                    Vector3 way = point - body.transform.position;
                    way.y = 0f;
                    if (way.magnitude < 0.08f) break;
                    body.transform.rotation = Quaternion.Slerp(body.transform.rotation, Quaternion.LookRotation(way), 6f * Time.deltaTime);
                    body.Move(Vector3.ClampMagnitude(way.normalized * (player.moveSpeed * Time.deltaTime), way.magnitude));
                    yield return null;
                }
            }
        }

        private bool Pressed(Transform target)
        {
            if (_autoTarget != target) return Input.GetKeyDown(KeyCode.E);
            _autoTarget = null;
            return true;
        }

        private void ShowCinematicCamera(bool on)
        {
            cinematicCamera.enabled = on;
            gameplayCamera.enabled = !on;
        }

        private void BeginPlay()
        {
            _phase = Phase.Play;
            introDirector.Stop();
            ShowCinematicCamera(false);
            player.SetControlsEnabled(true);
            _subtitle = intro;
        }

        private void End(Phase phase, string message)
        {
            _phase = phase;
            _prompt = "";
            _subtitle = message;
            player.SetControlsEnabled(false);
        }

        private void Update()
        {
            if (Input.GetKeyDown(KeyCode.R))
            {
                SceneManager.LoadScene(SceneManager.GetActiveScene().buildIndex);
                return;
            }
            switch (_phase)
            {
                case Phase.Intro:
                    bool skipped = Input.GetKeyDown(KeyCode.Space) || Input.GetKeyDown(KeyCode.Escape);
                    if (skipped || introDirector.state != PlayState.Playing) BeginPlay();
                    return;
                case Phase.Play:
                    Play();
                    return;
                default:
                    if (Input.GetKeyDown(KeyCode.Escape)) Application.Quit();
                    return;
            }
        }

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
                    End(Phase.TimeUp, text.time_up);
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
                _prompt = $"[E] {goals[near.goal].label}";
                if (Pressed(near.target)) Finish(near);
            }
            else if (!_doorOpened && DistanceTo(door) <= interactDistance)
            {
                bool unlocked = stops.All(s => s.finished);
                _prompt = unlocked ? $"[E] {text.open_door}" : text.locked;
                if (unlocked && Pressed(door))
                {
                    _doorOpened = true;
                    AudioSource.PlayClipAtPoint(doorOpen, door.position + Vector3.up);
                    _subtitle = text.leave;
                }
                else if (!unlocked && Input.GetKeyDown(KeyCode.E))
                {
                    AudioSource.PlayClipAtPoint(locked, door.position + Vector3.up);
                }
            }
            else if (_doorOpened && DistanceTo(exitZone) <= 1.2f)
            {
                End(Phase.Ending, $"{ending}\n{text.again}");
                _voice.PlayOneShot(endingSound);
                ShowCinematicCamera(true);
                // The doorway, not the door: that has slid aside by now.
                cinematicCamera.transform.position = _doorClosedPos + new Vector3(0f, 2.2f, -3.2f);
                cinematicCamera.transform.LookAt(_doorClosedPos + Vector3.up * 1.1f);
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
                _subtitle = goal.done;
                _voice.PlayOneShot(all ? unlocked : goalDone, 0.6f);
            }
            if (all) _subtitle = $"{goal.done} {text.unlocked}";
        }

        private int Left(int goal) => stops.Count(s => s.goal == goal && !s.finished);

        private void OnGUI()
        {
            float scale = Mathf.Max(1f, Screen.height / 900f);
            GUI.matrix = Matrix4x4.Scale(new Vector3(scale, scale, 1f));
            float width = Screen.width / scale;
            float height = Screen.height / scale;
            GUIStyle line = new GUIStyle(GUI.skin.label) { fontSize = 17, wordWrap = true, richText = true };
            GUIStyle centered = new GUIStyle(line) { fontSize = 19, alignment = TextAnchor.MiddleCenter };

            if (_phase == Phase.Play)
            {
                bool timed = timeLimit > 0f;
                Panel(new Rect(20, 20, 380, 52 + goals.Length * 26 + (timed ? 28 : 0)));
                GUI.Label(new Rect(36, 28, 350, 28), $"<b>{title}</b>", line);
                float y = 60;
                for (int i = 0; i < goals.Length; i++, y += 26)
                {
                    int done = goals[i].count - Left(i);
                    string progress = goals[i].count > 1 ? $"  {done}/{goals[i].count}" : "";
                    GUI.color = done == goals[i].count ? doneColor : Color.white;
                    GUI.Label(new Rect(36, y, 350, 26), goals[i].label + progress, line);
                    GUI.color = Color.white;
                }
                if (timed)
                {
                    int seconds = Mathf.CeilToInt(_timeLeft);
                    GUI.Label(new Rect(36, y, 350, 26), $"{text.time_left} {seconds / 60}:{seconds % 60:00}", line);
                }
            }
            if (_prompt != "")
            {
                Rect box = new Rect(width * 0.5f - 230, height * 0.58f, 460, 44);
                Panel(box);
                GUI.Label(box, _prompt, centered);
            }
            Rect caption = new Rect(width * 0.5f - 420, height - 108, 840, 76);
            Panel(caption);
            GUI.Label(caption, _subtitle, centered);
        }

        private static void Panel(Rect area)
        {
            GUI.color = new Color(0f, 0f, 0f, 0.62f);
            GUI.DrawTexture(area, Texture2D.whiteTexture);
            GUI.color = Color.white;
        }
    }
}
