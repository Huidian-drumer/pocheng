namespace StrategyDefense.ToonyPeopleProduction
{
    /// <summary>
    /// Generic rider-and-horse animation presenter. It deliberately remains separate
    /// from InfantryPresenter so the gameplay layer never needs to understand the
    /// mounted Generic skeleton.
    /// </summary>
    public sealed class MountedAnimatorPresenter : MountedPresenter
    {
        public override void PlayState(UnitAnimationState state, float normalizedTime = 0f)
        {
            if (state == UnitAnimationState.Walk || state == UnitAnimationState.Run)
            {
                CurrentAnimationState = state;
                CurrentMoveSpeed = state == UnitAnimationState.Run ? 1f : 0.45f;
                CurrentMountedMoveSpeed(CurrentMoveSpeed);
                if (!TryPlayState(state.ToString(), normalizedTime)) TryPlayState("MountedMove", normalizedTime);
                return;
            }
            base.PlayState(state, normalizedTime);
        }

        public override void SetMoveSpeed(float normalizedSpeed)
        {
            float clamped = UnityEngine.Mathf.Clamp01(normalizedSpeed);
            CurrentMoveSpeed = clamped;
            CurrentAnimationState = clamped <= 0.01f
                ? UnitAnimationState.Idle
                : clamped >= 0.72f ? UnitAnimationState.Run : UnitAnimationState.Walk;
            CurrentMountedMoveSpeed(clamped);
            if (clamped <= 0.01f)
            {
                TryPlayState("Idle", 0f);
            }
            else
            {
                string locomotion = clamped >= 0.72f ? "Run" : "Walk";
                if (!TryPlayState(locomotion, 0f)) TryPlayState("MountedMove", 0f);
            }
        }

        private void CurrentMountedMoveSpeed(float value)
        {
            SetFloatIfPresent("MoveSpeed", value);
            SetFloatIfPresent("Speed", value);
            SetFloatIfPresent("MountedSpeed", value);
        }
    }
}
