using System;
using System.Collections;
using System.IO;
using System.Linq;
using UnityEngine;

namespace Zoawu.Game
{
    /// <summary>
    /// The build proof: the packaged game plays itself with real collisions and the normal interaction
    /// code, and exits with 0 only if it reaches its ending. `-zoawu-playthrough` takes pictures and
    /// records sound and subtitles. With `-zoawu-camera` it measures the camera in every frame instead,
    /// and watches, reloads and skips the opening to compare the worlds they leave.
    /// </summary>
    public sealed partial class RoomGame
    {
        /// <summary>The world is compared this long after the player got control.</summary>
        private const float CompareAfter = 2.5f;

        private enum Take { Watched, Reloaded, Skipped }

        /// <summary>Goes on when the room starts again.</summary>
        private static Take s_take;
        private static CameraRecord s_record;

        private bool _isProof;
        /// <summary>Used in place of a key press. It still has to be in range.</summary>
        private Transform _autoTarget;

        private void StartProof(string[] args)
        {
            string directory = GameSettings.Argument(args, "-zoawu-playthrough");
            if (directory == null) return;
            _isProof = true;
            player.ignoresInput = true;
            Application.runInBackground = true;
            StartCoroutine(args.Contains("-zoawu-camera") ? MeasureCamera(directory) : PlayThrough(directory));
        }

        private IEnumerator PlayThrough(string directory)
        {
            SoundRecorder recorder = FindAnyObjectByType<AudioListener>().gameObject.AddComponent<SoundRecorder>();
            yield return new WaitWhile(() => _phase == Phase.Loading);
            yield return Photograph(intro, directory, () => _phase == Phase.Intro);
            // To its end, so that every line is seen and play takes over by itself.
            yield return new WaitWhile(() => _phase <= Phase.Intro || view.Share > 0f);
            yield return new WaitForSecondsRealtime(1f);
            yield return Capture(directory, "play.png");
            yield return PlayToTheEnd();
            yield return Photograph(ending, directory, () => _phase == Phase.Ending);
            yield return new WaitWhile(() => _dialogue.Busy);
            recorder.Save(Path.Combine(directory, "playthrough.wav"));
            File.WriteAllText(Path.Combine(directory, "subtitles.json"), _dialogue.RecordAsJson());
            Finish();
        }

        private IEnumerator MeasureCamera(string directory)
        {
            // The limits are per frame, so they mean something only at a known rate.
            QualitySettings.vSyncCount = 0;
            Application.targetFrameRate = 60;
            s_record ??= new CameraRecord();
            StartCoroutine(s_record.Follow(view, s_take.ToString(), () => _phase.ToString()));
            if (s_take == Take.Skipped)
            {
                yield return new WaitUntil(() => intro.Seconds > intro.Length * 0.45f);
                SkipIntro();
            }
            yield return new WaitUntil(() => _phase == Phase.Play && Time.time >= _playedSince + CompareAfter);
            s_record.Remember(s_take.ToString(), Story());
            if (s_take != Take.Skipped)
            {
                s_introSeen = ++s_take == Take.Reloaded;
                Restart();
                yield break;
            }
            yield return PlayToTheEnd();
            yield return new WaitUntil(() => ending.Seconds >= ending.Length - 0.05f || _phase != Phase.Ending);
            yield return s_record.Save(Path.Combine(directory, "camera.json"));
            Finish();
        }

        /// <summary>What the story has changed that no object in the room shows.</summary>
        private float[] Story() =>
            new[] { (float)_phase, _doorOpened ? 1f : 0f, _timeLeft }.Concat(stops.Select(s => s.finished ? 1f : 0f)).ToArray();

        private IEnumerator PlayToTheEnd()
        {
            foreach (Stop stop in stops)
            {
                yield return Walk(stop.route);
                yield return Use(stop.target);
                if (!stop.finished) Fail($"Could not finish '{_settings.Words.Goal(goals[stop.goal].id)}'.");
            }
            yield return Walk(exitRoute.Take(exitRoute.Length - 1).ToArray());
            yield return Use(door);
            yield return new WaitForSecondsRealtime(1.2f);
            // Hears the last line out, unless the clock is about to run out.
            yield return new WaitWhile(() => _dialogue.Busy && (timeLimit <= 0f || _timeLeft > 10f) && _phase == Phase.Play);
            yield return Walk(exitRoute.Skip(exitRoute.Length - 1).ToArray());
            yield return null;
        }

        private void Finish()
        {
            if (_phase == Phase.Ending) Application.Quit(0);
            else Fail(_phase == Phase.TimeUp ? "The time limit ran out." : "The exit was not reached.");
        }

        private static void Fail(string reason)
        {
            Debug.LogError($"[Zoawu] Playthrough failed: {reason}");
            Application.Quit(1);
        }

        private IEnumerator Photograph(Cinematic scene, string directory, Func<bool> isOn)
        {
            for (int i = 0; i < scene.shotMarks.Length; i++)
            {
                float mark = scene.shotMarks[i];
                yield return new WaitUntil(() => scene.Seconds > mark || !isOn());
                if (!isOn()) Fail($"The {scene.scene} did not play.");
                yield return Capture(directory, scene.shotFrames[i]);
            }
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
            Transform body = player.transform;
            float turning = 0f;
            foreach (Vector3 point in route)
            {
                for (float t = 0f; t < 6f && _phase == Phase.Play; t += Time.deltaTime)
                {
                    Vector3 way = point - body.position;
                    way.y = 0f;
                    if (way.magnitude < 0.08f) break;
                    float yaw = Mathf.SmoothDampAngle(body.eulerAngles.y, Quaternion.LookRotation(way).eulerAngles.y, ref turning, 0.25f);
                    body.rotation = Quaternion.Euler(0f, yaw, 0f);
                    // Never faster than it can still stop at the point, so that it does not cut or miss a corner.
                    player.autoWalk = way.normalized * Mathf.Min(player.moveSpeed, Mathf.Sqrt(1.6f * player.acceleration * way.magnitude));
                    yield return null;
                }
            }
            player.autoWalk = Vector3.zero;
        }
    }
}
