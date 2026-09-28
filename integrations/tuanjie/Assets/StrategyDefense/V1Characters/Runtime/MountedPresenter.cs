using UnityEngine;

namespace StrategyDefense.ToonyPeopleProduction
{
    /// <summary>
    /// Shared mounted presentation contract. Gameplay can continue to address the
    /// base UnitPresentation while presentation code retains explicit rider/horse roots.
    /// </summary>
    public class MountedPresenter : UnitPresentation
    {
        public Transform riderRoot;
        public Transform horseRoot;

        public bool HasCompleteMountedRig => riderRoot != null && horseRoot != null;
    }
}
