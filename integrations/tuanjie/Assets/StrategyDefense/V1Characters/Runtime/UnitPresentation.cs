using System;
using System.Linq;
using UnityEngine;
using UnityEngine.Rendering;

namespace StrategyDefense.ToonyPeopleProduction
{
    public enum FactionVisual
    {
        Blue = 0,
        Red = 1
    }

    public enum UnitRole
    {
        Infantry = 0,
        Spearman = 1,
        Archer = 2,
        Shield = 3,
        LightCavalry = 4,
        Engineer = 5,
        General = 6
    }

    public enum UnitAnimationState
    {
        Idle = 0,
        Walk = 1,
        Run = 2,
        Attack = 3,
        Hit = 4,
        Death = 5
    }

    public enum AnimationDistanceTier
    {
        Near = 0,
        Mid = 1,
        Far = 2
    }

    /// <summary>
    /// Presentation-only bridge for a Strategy Defense unit. Gameplay and simulation
    /// remain responsible for position and state selection; this component only applies
    /// faction visuals and displays the requested animation state.
    /// </summary>
    public class UnitPresentation : MonoBehaviour
    {
        [Header("Identity")]
        public UnitRole role;
        public FactionVisual faction;

        [Header("Production references")]
        public Animator animator;
        public Renderer[] characterRenderers = Array.Empty<Renderer>();
        public Material blueMaterial;
        public Material redMaterial;

        [Header("Distance update policy")]
        public bool automaticDistanceUpdates = true;
        public Camera distanceCamera;
        [Min(0.1f)] public float nearDistance = 18f;
        [Min(0.1f)] public float midDistance = 34f;
        [Range(1f, 60f)] public float midUpdateHz = 15f;
        [Range(1f, 30f)] public float farUpdateHz = 5f;
        [Range(0.05f, 2f)] public float distanceCheckInterval = 0.25f;
        public bool disableFarShadows = true;

        public AnimationDistanceTier CurrentDistanceTier { get; protected set; } = AnimationDistanceTier.Near;
        public UnitAnimationState CurrentAnimationState { get; protected set; } = UnitAnimationState.Idle;
        public float CurrentMoveSpeed { get; protected set; }

        private float distanceCheckAccumulator;
        private float manualUpdateAccumulator;
        private bool initialized;

        protected virtual void Awake()
        {
            InitializeIfNeeded();
        }

        protected virtual void OnEnable()
        {
            InitializeIfNeeded();
            ApplyFactionMaterial();
        }

        protected virtual void Update()
        {
            if (!automaticDistanceUpdates || animator == null) return;
            Camera cameraToUse = distanceCamera != null ? distanceCamera : Camera.main;
            TickDistanceUpdate(Time.unscaledDeltaTime, cameraToUse);
        }

        public virtual void InitializeIfNeeded()
        {
            if (initialized) return;
            if (animator == null) animator = GetComponentInChildren<Animator>(true);
            if (characterRenderers == null || characterRenderers.Length == 0)
            {
                characterRenderers = GetComponentsInChildren<Renderer>(true)
                    .Where(renderer => renderer != null)
                    .ToArray();
            }

            if (animator != null)
            {
                animator.applyRootMotion = false;
                animator.updateMode = AnimatorUpdateMode.Normal;
                animator.cullingMode = AnimatorCullingMode.CullUpdateTransforms;
                animator.keepAnimatorControllerStateOnDisable = true;
            }
            initialized = true;
        }

        public virtual void SetFaction(FactionVisual value)
        {
            faction = value;
            ApplyFactionMaterial();
        }

        public virtual void ApplyFactionMaterial()
        {
            Material material = faction == FactionVisual.Blue ? blueMaterial : redMaterial;
            if (material == null || characterRenderers == null) return;

            foreach (Renderer renderer in characterRenderers)
            {
                if (renderer == null) continue;
                Material[] current = renderer.sharedMaterials;
                if (current == null || current.Length == 0) continue;
                var replacements = new Material[current.Length];
                for (int index = 0; index < replacements.Length; index++) replacements[index] = material;
                renderer.sharedMaterials = replacements;
            }
        }

        public virtual void SetMoveSpeed(float normalizedSpeed)
        {
            CurrentMoveSpeed = Mathf.Clamp01(normalizedSpeed);
            SetFloatIfPresent("MoveSpeed", CurrentMoveSpeed);
            SetFloatIfPresent("Speed", CurrentMoveSpeed);

            if (CurrentMoveSpeed <= 0.01f)
            {
                CurrentAnimationState = UnitAnimationState.Idle;
                TryPlayState("Idle", 0f);
            }
            else
            {
                CurrentAnimationState = CurrentMoveSpeed >= 0.72f ? UnitAnimationState.Run : UnitAnimationState.Walk;
                string requested = CurrentAnimationState == UnitAnimationState.Run ? "Run" : "Walk";
                if (!TryPlayState(requested, 0f)) TryPlayState("Move", 0f);
            }
        }

        public virtual void PlayAttack()
        {
            CurrentAnimationState = UnitAnimationState.Attack;
            if (!TrySetTrigger("Attack")) TryPlayState("Attack", 0f);
        }

        public virtual void PlayHit()
        {
            CurrentAnimationState = UnitAnimationState.Hit;
            if (!TrySetTrigger("Hit")) TryPlayState("Hit", 0f);
        }

        public virtual void PlayDeath()
        {
            CurrentAnimationState = UnitAnimationState.Death;
            if (HasParameter("Dead", AnimatorControllerParameterType.Bool))
            {
                animator.SetBool("Dead", true);
            }
            else if (!TrySetTrigger("Death") && !TrySetTrigger("Die"))
            {
                TryPlayState("Death", 0f);
            }
        }

        public virtual void PlayState(string state, float normalizedTime = 0f)
        {
            if (Enum.TryParse(state, true, out UnitAnimationState parsed)) CurrentAnimationState = parsed;
            TryPlayState(state, normalizedTime);
        }

        public virtual void PlayState(UnitAnimationState state, float normalizedTime = 0f)
        {
            CurrentAnimationState = state;
            switch (state)
            {
                case UnitAnimationState.Walk:
                    CurrentMoveSpeed = 0.45f;
                    SetFloatIfPresent("MoveSpeed", CurrentMoveSpeed);
                    SetFloatIfPresent("Speed", CurrentMoveSpeed);
                    if (!TryPlayState("Walk", normalizedTime)) TryPlayState("Move", normalizedTime);
                    break;
                case UnitAnimationState.Run:
                    CurrentMoveSpeed = 1f;
                    SetFloatIfPresent("MoveSpeed", CurrentMoveSpeed);
                    SetFloatIfPresent("Speed", CurrentMoveSpeed);
                    if (!TryPlayState("Run", normalizedTime)) TryPlayState("Move", normalizedTime);
                    break;
                default:
                    if (state == UnitAnimationState.Idle) CurrentMoveSpeed = 0f;
                    TryPlayState(state.ToString(), normalizedTime);
                    break;
            }
        }

        public virtual void SetAutomaticDistanceUpdates(bool enabled)
        {
            automaticDistanceUpdates = enabled;
            if (!enabled && animator != null)
            {
                animator.enabled = true;
                animator.cullingMode = AnimatorCullingMode.AlwaysAnimate;
            }
        }

        public virtual void TickDistanceUpdate(float deltaTime, Camera cameraToUse)
        {
            if (animator == null) return;

            distanceCheckAccumulator += Mathf.Max(0f, deltaTime);
            if (cameraToUse != null && distanceCheckAccumulator >= distanceCheckInterval)
            {
                distanceCheckAccumulator = 0f;
                float squaredDistance = (cameraToUse.transform.position - transform.position).sqrMagnitude;
                AnimationDistanceTier requestedTier = squaredDistance <= nearDistance * nearDistance
                    ? AnimationDistanceTier.Near
                    : squaredDistance <= midDistance * midDistance
                        ? AnimationDistanceTier.Mid
                        : AnimationDistanceTier.Far;
                SetDistanceTier(requestedTier);
            }

            if (CurrentDistanceTier == AnimationDistanceTier.Near)
            {
                if (!animator.enabled) animator.enabled = true;
                return;
            }

            float frequency = CurrentDistanceTier == AnimationDistanceTier.Mid ? midUpdateHz : farUpdateHz;
            float interval = 1f / Mathf.Max(1f, frequency);
            manualUpdateAccumulator += Mathf.Max(0f, deltaTime);
            if (manualUpdateAccumulator < interval) return;

            float accumulated = manualUpdateAccumulator;
            manualUpdateAccumulator = 0f;
            animator.enabled = true;
            animator.Update(accumulated);
            animator.enabled = false;
        }

        public virtual void SetDistanceTier(AnimationDistanceTier tier)
        {
            if (CurrentDistanceTier == tier) return;
            CurrentDistanceTier = tier;
            manualUpdateAccumulator = 0f;

            if (animator != null)
            {
                animator.cullingMode = tier == AnimationDistanceTier.Near
                    ? AnimatorCullingMode.CullUpdateTransforms
                    : AnimatorCullingMode.AlwaysAnimate;
                animator.enabled = tier == AnimationDistanceTier.Near;
            }

            if (characterRenderers == null) return;
            ShadowCastingMode shadowMode = disableFarShadows && tier == AnimationDistanceTier.Far
                ? ShadowCastingMode.Off
                : ShadowCastingMode.On;
            foreach (Renderer renderer in characterRenderers)
            {
                if (renderer != null) renderer.shadowCastingMode = shadowMode;
            }
        }

        public bool IsAnimationStateActive(UnitAnimationState state)
        {
            if (animator == null || !animator.isActiveAndEnabled) return false;
            AnimatorStateInfo info = animator.GetCurrentAnimatorStateInfo(0);
            string stateName = state.ToString();
            if (info.IsName(stateName) || info.IsName("Base Layer." + stateName)) return true;
            return (state == UnitAnimationState.Walk || state == UnitAnimationState.Run) &&
                   (info.IsName("Move") || info.IsName("Base Layer.Move") ||
                    info.IsName("MountedMove") || info.IsName("Base Layer.MountedMove"));
        }

        protected bool TryPlayState(string stateName, float normalizedTime)
        {
            InitializeIfNeeded();
            if (animator == null || animator.runtimeAnimatorController == null) return false;

            animator.applyRootMotion = false;
            if (!animator.enabled) animator.enabled = true;
            int shortHash = Animator.StringToHash(stateName);
            int fullHash = Animator.StringToHash("Base Layer." + stateName);
            if (animator.HasState(0, shortHash)) animator.Play(shortHash, 0, Mathf.Clamp01(normalizedTime));
            else if (animator.HasState(0, fullHash)) animator.Play(fullHash, 0, Mathf.Clamp01(normalizedTime));
            else return false;
            animator.Update(0f);
            return true;
        }

        protected bool HasAnimatorState(string stateName)
        {
            if (animator == null || animator.runtimeAnimatorController == null) return false;
            return animator.HasState(0, Animator.StringToHash(stateName)) ||
                   animator.HasState(0, Animator.StringToHash("Base Layer." + stateName));
        }

        protected bool TrySetTrigger(string parameterName)
        {
            if (!HasParameter(parameterName, AnimatorControllerParameterType.Trigger)) return false;
            animator.ResetTrigger(parameterName);
            animator.SetTrigger(parameterName);
            return true;
        }

        protected void SetFloatIfPresent(string parameterName, float value)
        {
            if (HasParameter(parameterName, AnimatorControllerParameterType.Float)) animator.SetFloat(parameterName, value);
        }

        protected bool HasParameter(string parameterName, AnimatorControllerParameterType type)
        {
            if (animator == null || animator.runtimeAnimatorController == null) return false;
            int hash = Animator.StringToHash(parameterName);
            foreach (AnimatorControllerParameter parameter in animator.parameters)
            {
                if (parameter.nameHash == hash && parameter.type == type) return true;
            }
            return false;
        }

        protected virtual void Reset()
        {
            animator = GetComponentInChildren<Animator>(true);
            characterRenderers = GetComponentsInChildren<Renderer>(true);
        }
    }
}
