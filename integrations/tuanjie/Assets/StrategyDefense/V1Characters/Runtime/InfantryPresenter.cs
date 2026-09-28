using UnityEngine;

namespace StrategyDefense.ToonyPeopleProduction
{
    /// <summary>
    /// Humanoid-ground-unit presentation. Archer can route attacks through the
    /// optional RangedAttack state; shield units only advertise Block when a real
    /// source clip is assigned by the production builder.
    /// </summary>
    public sealed class InfantryPresenter : UnitPresentation
    {
        public bool usesRangedAttack;
        public bool supportsBlock;

        public override void PlayAttack()
        {
            if (usesRangedAttack && HasAnimatorState("RangedAttack"))
            {
                CurrentAnimationState = UnitAnimationState.Attack;
                TryPlayState("RangedAttack", 0f);
                return;
            }
            base.PlayAttack();
        }

        public bool PlayBlock(float normalizedTime = 0f)
        {
            if (!supportsBlock || !HasAnimatorState("Block")) return false;
            return TryPlayState("Block", normalizedTime);
        }
    }
}
