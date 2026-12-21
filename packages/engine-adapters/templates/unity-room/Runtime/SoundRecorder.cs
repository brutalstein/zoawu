using System.Collections.Generic;
using System.IO;
using UnityEngine;

namespace Zoawu.Game
{
    /// <summary>
    /// Writes down everything the listener hears during the playthrough, and keeps the speakers
    /// silent meanwhile. Only the playthrough adds it.
    /// </summary>
    public sealed class SoundRecorder : MonoBehaviour
    {
        private readonly List<short> _samples = new List<short>();
        private int _channels = 2;

        // Runs on the audio thread.
        private void OnAudioFilterRead(float[] data, int channels)
        {
            lock (_samples)
            {
                _channels = channels;
                foreach (float value in data) _samples.Add((short)(Mathf.Clamp(value, -1f, 1f) * short.MaxValue));
            }
            System.Array.Clear(data, 0, data.Length);
        }

        public void Save(string path)
        {
            lock (_samples)
            {
                int rate = AudioSettings.outputSampleRate;
                using BinaryWriter file = new BinaryWriter(File.Create(path));
                file.Write("RIFF".ToCharArray());
                file.Write(36 + _samples.Count * 2);
                file.Write("WAVEfmt ".ToCharArray());
                file.Write(16);
                file.Write((short)1);
                file.Write((short)_channels);
                file.Write(rate);
                file.Write(rate * _channels * 2);
                file.Write((short)(_channels * 2));
                file.Write((short)16);
                file.Write("data".ToCharArray());
                file.Write(_samples.Count * 2);
                foreach (short sample in _samples) file.Write(sample);
            }
        }
    }
}
