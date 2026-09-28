using UnityEngine;
using UnityEngine.EventSystems;

namespace StrategyDefense.G45
{
    public sealed class G45CameraController : MonoBehaviour
    {
        public Camera controlledCamera;
        public Vector3 homeTarget = new Vector3(0f, 0f, 0f);
        public float battleOrthographicSize = 20f;
        public float overviewOrthographicSize = 27f;
        public float minOrthographicSize = 11f;
        public float maxOrthographicSize = 28f;
        public Vector2 xLimits = new Vector2(-18f, 18f);
        public Vector2 zLimits = new Vector2(-12f, 12f);
        public float zoomSpeed = 2.2f;
        public float dragWorldPerPixel = 0.035f;

        private Vector3 cameraOffset;
        private Vector3 pointerStart;
        private Vector3 targetStart;
        private bool pointerDown;
        private bool dragging;
        private bool clickReady;
        private Vector2 releasedScreenPoint;
        private int activeTouchFingerId = -1;

        public bool IsDragging => dragging;

        private void Awake()
        {
            if (controlledCamera == null) controlledCamera = Camera.main;
            if (controlledCamera != null)
            {
                cameraOffset = controlledCamera.transform.position - homeTarget;
                controlledCamera.orthographic = true;
                controlledCamera.orthographicSize = battleOrthographicSize;
            }
        }

        private void Update()
        {
            if (controlledCamera == null) return;

            // Touch is handled explicitly so MiniGame does not depend on platform
            // mouse emulation and so UI pointer ids are respected. Returning here
            // also prevents a touch gesture from being processed a second time by
            // the desktop mouse path on platforms that synthesize mouse events.
            if (Input.touchCount > 0)
            {
                HandleTouchInput();
                return;
            }

            float wheel = Input.mouseScrollDelta.y;
            if (Mathf.Abs(wheel) > 0.01f && !PointerOverUi())
            {
                controlledCamera.orthographicSize = Mathf.Clamp(
                    controlledCamera.orthographicSize - wheel * zoomSpeed,
                    minOrthographicSize,
                    maxOrthographicSize);
            }

            if (Input.GetMouseButtonDown(0) && !PointerOverUi())
            {
                pointerDown = true;
                dragging = false;
                clickReady = false;
                pointerStart = Input.mousePosition;
                targetStart = CurrentTarget();
            }
            if (pointerDown && Input.GetMouseButton(0))
            {
                Vector3 delta = Input.mousePosition - pointerStart;
                if (delta.sqrMagnitude > 64f) dragging = true;
                if (dragging)
                {
                    float scale = controlledCamera.orthographicSize / battleOrthographicSize;
                    Vector3 target = targetStart + new Vector3(-delta.x, 0f, -delta.y) * dragWorldPerPixel * scale;
                    SetTarget(ClampTarget(target));
                }
            }
            if (pointerDown && Input.GetMouseButtonUp(0))
            {
                releasedScreenPoint = Input.mousePosition;
                clickReady = !dragging;
                pointerDown = false;
            }

        }

        private void HandleTouchInput()
        {
            if (Input.touchCount >= 2)
            {
                Touch left = Input.GetTouch(0);
                Touch right = Input.GetTouch(1);
                // A pinch is never a deployment click, even when one finger lifts
                // before the other. A new one-finger gesture must begin afterward.
                pointerDown = false;
                dragging = true;
                clickReady = false;
                activeTouchFingerId = -1;
                Vector2 previousLeft = left.position - left.deltaPosition;
                Vector2 previousRight = right.position - right.deltaPosition;
                float previousDistance = Vector2.Distance(previousLeft, previousRight);
                float currentDistance = Vector2.Distance(left.position, right.position);
                controlledCamera.orthographicSize = Mathf.Clamp(
                    controlledCamera.orthographicSize - (currentDistance - previousDistance) * 0.018f,
                    minOrthographicSize,
                    maxOrthographicSize);
                return;
            }

            Touch touch = Input.GetTouch(0);
            switch (touch.phase)
            {
                case TouchPhase.Began:
                    clickReady = false;
                    if (PointerOverUi(touch.fingerId))
                    {
                        pointerDown = false;
                        activeTouchFingerId = -1;
                        return;
                    }
                    pointerDown = true;
                    dragging = false;
                    activeTouchFingerId = touch.fingerId;
                    pointerStart = touch.position;
                    targetStart = CurrentTarget();
                    break;

                case TouchPhase.Moved:
                case TouchPhase.Stationary:
                    if (!pointerDown || touch.fingerId != activeTouchFingerId) return;
                    Vector3 delta = (Vector3)touch.position - pointerStart;
                    if (delta.sqrMagnitude > 64f) dragging = true;
                    if (dragging)
                    {
                        float scale = controlledCamera.orthographicSize / battleOrthographicSize;
                        Vector3 target = targetStart + new Vector3(-delta.x, 0f, -delta.y)
                            * dragWorldPerPixel * scale;
                        SetTarget(ClampTarget(target));
                    }
                    break;

                case TouchPhase.Ended:
                case TouchPhase.Canceled:
                    if (!pointerDown || touch.fingerId != activeTouchFingerId) return;
                    releasedScreenPoint = touch.position;
                    clickReady = touch.phase == TouchPhase.Ended && !dragging;
                    pointerDown = false;
                    activeTouchFingerId = -1;
                    break;
            }
        }

        public bool TryConsumeWorldClick(out Vector2 screenPoint)
        {
            if (!clickReady)
            {
                screenPoint = default;
                return false;
            }
            clickReady = false;
            screenPoint = releasedScreenPoint;
            return true;
        }

        public void ReturnHome()
        {
            controlledCamera.orthographicSize = battleOrthographicSize;
            SetTarget(homeTarget);
        }

        public void ShowOverview()
        {
            controlledCamera.orthographicSize = overviewOrthographicSize;
            SetTarget(homeTarget);
        }

        /// <summary>
        /// Used only by the explicitly enabled acceptance evidence driver to frame
        /// a live runtime state. This changes presentation camera state only; it
        /// does not reveal units or mutate gameplay visibility.
        /// </summary>
        public void FocusWorldForEvidence(Vector3 target, float orthographicSize)
        {
            if (controlledCamera == null) return;
            controlledCamera.orthographicSize = Mathf.Clamp(
                orthographicSize,
                minOrthographicSize,
                maxOrthographicSize);
            SetTarget(ClampTarget(target));
        }

        private Vector3 CurrentTarget()
        {
            return controlledCamera.transform.position - cameraOffset;
        }

        private void SetTarget(Vector3 target)
        {
            controlledCamera.transform.position = target + cameraOffset;
        }

        private Vector3 ClampTarget(Vector3 value)
        {
            value.x = Mathf.Clamp(value.x, xLimits.x, xLimits.y);
            value.z = Mathf.Clamp(value.z, zLimits.x, zLimits.y);
            value.y = homeTarget.y;
            return value;
        }

        private static bool PointerOverUi()
        {
            return EventSystem.current != null && EventSystem.current.IsPointerOverGameObject();
        }

        private static bool PointerOverUi(int pointerId)
        {
            return EventSystem.current != null && EventSystem.current.IsPointerOverGameObject(pointerId);
        }
    }
}
