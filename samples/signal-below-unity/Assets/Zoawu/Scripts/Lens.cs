using UnityEngine;

namespace Zoawu.Game
{
    /// <summary>
    /// The camera of a scene without its picture: a timeline moves it and sets how it looks, and
    /// CameraOperator shows it. The field names are those the timeline animates.
    /// </summary>
    public sealed class Lens : MonoBehaviour
    {
        /// <summary>In millimeters, on a sensor 24 mm high.</summary>
        public float focalLength = CameraOperator.PlayLens;
        /// <summary>The distance that is sharp, in meters.</summary>
        public float focusDistance = 4f;
        /// <summary>The f-stop. A small one leaves everything else soft.</summary>
        public float aperture = CameraOperator.PlayStop;
    }
}
