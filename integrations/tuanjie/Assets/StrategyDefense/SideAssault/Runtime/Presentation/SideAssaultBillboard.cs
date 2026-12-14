using UnityEngine;

namespace StrategyDefense.SideAssault
{
    public sealed class SideAssaultBillboard : MonoBehaviour
    {
        public Camera targetCamera;
        public bool keepVertical = true;

        private void LateUpdate()
        {
            Camera camera = targetCamera != null ? targetCamera : Camera.main;
            if (camera == null) return;
            Vector3 direction = transform.position - camera.transform.position;
            if (keepVertical) direction.y = 0f;
            if (direction.sqrMagnitude < 0.0001f) return;
            transform.rotation = Quaternion.LookRotation(direction.normalized, Vector3.up);
        }
    }
}
