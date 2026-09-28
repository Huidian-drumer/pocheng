using System;
using System.Collections.Generic;
using System.Linq;
using StrategyDefense.ToonyPeopleProduction;
using UnityEngine;

namespace StrategyDefense.Breakthrough
{
    /// <summary>
    /// Read-only 3D projection of breakthrough snapshots/events. Simulation owns
    /// positions, HP, attacks, projectiles, deaths, orders and results.
    /// </summary>
    public sealed class BreakthroughPresentationController : MonoBehaviour
    {
        private sealed class UnitVisual
        {
            public string unitId;
            public string squadId;
            public string faction;
            public GameObject root;
            public UnitPresentation presentation;
            public Vector3 targetPosition;
            public Quaternion targetRotation;
            public long lastSequence;
            public bool alive;
            public float deathUntil;
            public string animationIntent;
        }

        private sealed class ProjectileVisual
        {
            public string attackId;
            public GameObject root;
            public string sourceStructureId;
            public string targetSquadId;
            public long launchTick;
            public long hitTick;
            public long lastSequence;
        }

        public BreakthroughMapCoordinateAdapter coordinates;
        public Transform unitRoot;
        public Transform projectileRoot;
        public GameObject infantryPrefab;
        public GameObject spearmanPrefab;
        public GameObject archerPrefab;
        public GameObject shieldPrefab;
        public BreakthroughStructurePresenter[] structurePresenters =
            Array.Empty<BreakthroughStructurePresenter>();
        public BreakthroughDeploymentZonePresenter[] deploymentPresenters =
            Array.Empty<BreakthroughDeploymentZonePresenter>();
        [Range(2f, 30f)] public float interpolationSpeed = 12f;

        private readonly Dictionary<string, UnitVisual> units =
            new Dictionary<string, UnitVisual>(StringComparer.Ordinal);
        private readonly Dictionary<string, ProjectileVisual> projectiles =
            new Dictionary<string, ProjectileVisual>(StringComparer.Ordinal);
        private readonly Dictionary<string, BreakthroughStructurePresenter> structures =
            new Dictionary<string, BreakthroughStructurePresenter>(StringComparer.Ordinal);
        private readonly Dictionary<string, BreakthroughDeploymentZonePresenter> zones =
            new Dictionary<string, BreakthroughDeploymentZonePresenter>(StringComparer.Ordinal);
        private BreakthroughGameplaySnapshotDto latestSnapshot;
        private string currentMatchId = string.Empty;

        public BreakthroughGameplaySnapshotDto LatestSnapshot => latestSnapshot;

        private void Awake()
        {
            unitRoot = EnsureRoot(unitRoot, "Breakthrough Runtime Units");
            projectileRoot = EnsureRoot(projectileRoot, "Breakthrough Runtime Projectiles");
            foreach (BreakthroughStructurePresenter presenter in structurePresenters)
                if (presenter != null && !string.IsNullOrEmpty(presenter.structureId))
                    structures[presenter.structureId] = presenter;
            foreach (BreakthroughDeploymentZonePresenter presenter in deploymentPresenters)
                if (presenter != null && !string.IsNullOrEmpty(presenter.zoneId))
                    zones[presenter.zoneId] = presenter;
        }

        private void Update()
        {
            float blend = 1f - Mathf.Exp(-interpolationSpeed * Time.unscaledDeltaTime);
            foreach (UnitVisual visual in units.Values)
            {
                if (visual.root == null) continue;
                if (!visual.alive && Time.unscaledTime >= visual.deathUntil)
                {
                    visual.root.SetActive(false);
                    continue;
                }
                if (!visual.root.activeSelf) continue;
                visual.root.transform.position = Vector3.Lerp(
                    visual.root.transform.position,
                    visual.targetPosition,
                    blend);
                visual.root.transform.rotation = Quaternion.Slerp(
                    visual.root.transform.rotation,
                    visual.targetRotation,
                    blend);
            }
            UpdateProjectiles();
        }

        public void ApplySnapshot(BreakthroughGameplaySnapshotDto snapshot)
        {
            if (snapshot == null || coordinates == null) return;
            if (!string.Equals(currentMatchId, snapshot.matchId, StringComparison.Ordinal))
                ResetForMatch(snapshot.matchId);
            bool firstSnapshotForMatch = latestSnapshot == null;
            latestSnapshot = snapshot;
            long sequence = snapshot.snapshotSequence;
            var combined = new Dictionary<string, BreakthroughUnitSnapshotDto>(StringComparer.Ordinal);
            foreach (BreakthroughUnitSnapshotDto state in snapshot.units ?? Array.Empty<BreakthroughUnitSnapshotDto>())
                if (state != null && !string.IsNullOrEmpty(state.unitId)) combined[state.unitId] = state;
            foreach (BreakthroughUnitSnapshotDto state in snapshot.visibleEnemyUnits ?? Array.Empty<BreakthroughUnitSnapshotDto>())
                if (state != null && !string.IsNullOrEmpty(state.unitId)) combined[state.unitId] = state;

            foreach (BreakthroughUnitSnapshotDto state in combined.Values)
            {
                UnitVisual visual = EnsureUnit(state);
                if (visual == null) continue;
                visual.lastSequence = sequence;
                bool justDied = visual.alive && !state.alive;
                if (justDied)
                {
                    visual.deathUntil = Time.unscaledTime + 2.25f;
                    visual.presentation.PlayDeath();
                }
                bool factionVisible = state.visible
                    || string.Equals(state.faction, snapshot.playerFaction, StringComparison.OrdinalIgnoreCase);
                visual.root.SetActive((state.alive && factionVisible)
                    || (!state.alive && Time.unscaledTime < visual.deathUntil));
                visual.targetPosition = UnitWorldPosition(state);
                visual.targetRotation = Quaternion.Euler(0f, state.facing, 0f);
                ApplyAnimation(visual, state);
                visual.alive = state.alive;
            }

            foreach (UnitVisual visual in units.Values)
            {
                if (visual.lastSequence == sequence) continue;
                if (!string.Equals(visual.faction, snapshot.playerFaction, StringComparison.OrdinalIgnoreCase))
                {
                    // A hidden/missing enemy normally disappears immediately, but
                    // an authoritative death event/snapshot must be allowed to
                    // finish its short death presentation even when the enemy is
                    // omitted from the next visibility-filtered snapshot.
                    bool deathPresentationActive = !visual.alive
                        && Time.unscaledTime < visual.deathUntil;
                    visual.root.SetActive(deathPresentationActive);
                }
            }

            foreach (BreakthroughStructureSnapshotDto state in snapshot.structures
                         ?? Array.Empty<BreakthroughStructureSnapshotDto>())
                if (state != null && structures.TryGetValue(state.structureId, out BreakthroughStructurePresenter presenter))
                {
                    presenter.Apply(state);
                    if (firstSnapshotForMatch)
                        presenter.RecordRuntimeDiagnostic("FIRST_SNAPSHOT", snapshot.matchId, snapshot.phase);
                    if (string.Equals(snapshot.phase, "PREPARATION", StringComparison.OrdinalIgnoreCase))
                        presenter.RecordRuntimeDiagnostic("PREPARATION", snapshot.matchId, snapshot.phase);
                }

            var activeZones = (snapshot.activeDeploymentZones
                    ?? Array.Empty<BreakthroughDeploymentZoneStateDto>())
                .Where(zone => zone != null && !string.IsNullOrEmpty(zone.StableId))
                .GroupBy(zone => zone.StableId, StringComparer.Ordinal)
                .ToDictionary(group => group.Key, group => group.First(), StringComparer.Ordinal);
            bool selected = !string.IsNullOrEmpty(snapshot.selectedRole);
            foreach (KeyValuePair<string, BreakthroughDeploymentZonePresenter> pair in zones)
            {
                bool active = activeZones.TryGetValue(pair.Key, out BreakthroughDeploymentZoneStateDto zone);
                pair.Value.Apply(
                    active,
                    selected,
                    active ? zone.EffectivePlacementRadius : 0f,
                    active ? zone.radius : 0f);
            }

            foreach (BreakthroughProjectileSnapshotDto state in snapshot.pendingProjectiles
                         ?? Array.Empty<BreakthroughProjectileSnapshotDto>())
            {
                if (state == null || string.IsNullOrEmpty(state.attackId)) continue;
                ProjectileVisual visual = EnsureProjectile(state);
                visual.lastSequence = sequence;
                visual.launchTick = state.launchTick;
                visual.hitTick = state.hitTick;
                visual.sourceStructureId = state.sourceStructureId;
                visual.targetSquadId = state.targetSquadId;
            }
            foreach (ProjectileVisual visual in projectiles.Values)
                if (visual.lastSequence != sequence && visual.root != null) visual.root.SetActive(false);
        }

        private void ResetForMatch(string matchId)
        {
            foreach (UnitVisual visual in units.Values)
            {
                if (visual.root == null) continue;
                visual.root.SetActive(false);
                Destroy(visual.root);
            }
            units.Clear();

            foreach (ProjectileVisual visual in projectiles.Values)
            {
                if (visual.root == null) continue;
                visual.root.SetActive(false);
                Renderer renderer = visual.root.GetComponent<Renderer>();
                if (renderer != null && renderer.sharedMaterial != null)
                    Destroy(renderer.sharedMaterial);
                Destroy(visual.root);
            }
            projectiles.Clear();

            foreach (BreakthroughStructurePresenter presenter in structures.Values)
            {
                if (presenter == null) continue;
                presenter.ResetForMatch();
                if (!presenter.MatchResetStateIsClean)
                    Debug.LogError("[BREAKTHROUGH_STRUCTURE_MATCH_RESET_SELF_CHECK_FAILED] structure="
                        + presenter.structureId);
            }

            foreach (BreakthroughDeploymentZonePresenter presenter in zones.Values)
                if (presenter != null) presenter.ResetForMatch();

            latestSnapshot = null;
            currentMatchId = matchId ?? string.Empty;
            Debug.Log("[BREAKTHROUGH_PRESENTATION_MATCH_RESET] match=" + currentMatchId);
        }

        public void ApplyEvents(BreakthroughPresentationEventDto[] events)
        {
            foreach (BreakthroughPresentationEventDto evt in events
                         ?? Array.Empty<BreakthroughPresentationEventDto>())
            {
                if (evt == null) continue;
                if (!string.IsNullOrEmpty(evt.structureId)
                    && structures.TryGetValue(evt.structureId, out BreakthroughStructurePresenter structure))
                {
                    if (evt.kind == "STRUCTURE_HIT" || evt.kind == "HIT") structure.TriggerHit();
                    if (evt.kind == "STRUCTURE_DESTROYED" || evt.kind == "TOWER_DESTROYED"
                        || evt.kind == "CORE_DESTROYED") structure.TriggerDestroyed();
                }
                if (!string.IsNullOrEmpty(evt.attackId)
                    && (evt.kind == "TOWER_PROJECTILE_HIT"
                        || evt.kind == "TOWER_PROJECTILE_CANCELLED")
                    && projectiles.TryGetValue(evt.attackId, out ProjectileVisual projectile)
                    && projectile.root != null)
                    projectile.root.SetActive(false);

                // Gameplay events are squad-authoritative. A presentation squad may
                // contain several visible unit instances, so feedback is projected
                // to every member without inventing per-unit combat authority.
                if (evt.kind == "ATTACK_STARTED")
                {
                    ApplyToSquad(evt.squadId, unit => unit.presentation.PlayAttack());
                }
                else if (evt.kind == "SQUAD_HIT" || evt.kind == "HIT")
                {
                    string hitSquadId = !string.IsNullOrEmpty(evt.squadId)
                        ? evt.squadId
                        : evt.targetSquadId;
                    ApplyToSquad(hitSquadId, unit => unit.presentation.PlayHit());
                }
                else if (evt.kind == "SQUAD_DIED" || evt.kind == "UNIT_DIED")
                {
                    ApplyToSquad(evt.squadId, unit =>
                    {
                        unit.root.SetActive(true);
                        unit.deathUntil = Time.unscaledTime + 2.25f;
                        unit.presentation.PlayDeath();
                        unit.alive = false;
                    });
                }
            }
        }

        private void ApplyToSquad(string squadId, Action<UnitVisual> action)
        {
            if (string.IsNullOrEmpty(squadId) || action == null) return;
            foreach (UnitVisual unit in units.Values)
                if (string.Equals(unit.squadId, squadId, StringComparison.Ordinal)
                    && unit.root != null
                    && unit.presentation != null)
                    action(unit);
        }

        public BreakthroughStructurePresenter FindStructure(string id)
        {
            structures.TryGetValue(id, out BreakthroughStructurePresenter presenter);
            return presenter;
        }

        /// <summary>
        /// Projects a rejected deployment position back into the matching live
        /// zone. This is feedback only: it neither relocates the click nor
        /// changes the Simulation's deployment validation/selection state.
        /// </summary>
        public void ShowDeploymentConflict(string zoneId, BreakthroughPoint2Dto position)
        {
            if (coordinates == null || position == null || string.IsNullOrEmpty(zoneId)) return;
            if (!zones.TryGetValue(zoneId, out BreakthroughDeploymentZonePresenter presenter)
                || presenter == null) return;
            presenter.ShowBlocked(coordinates.GameplayToWorld(position));
        }

        private UnitVisual EnsureUnit(BreakthroughUnitSnapshotDto state)
        {
            if (units.TryGetValue(state.unitId, out UnitVisual existing)) return existing;
            GameObject prefab = PrefabForRole(state.role);
            if (prefab == null) return null;
            Vector3 position = UnitWorldPosition(state);
            GameObject instance = Instantiate(prefab, position,
                Quaternion.Euler(0f, state.facing, 0f), unitRoot);
            instance.name = "BREAKTHROUGH_" + state.unitId;
            UnitPresentation unitPresentation = instance.GetComponent<UnitPresentation>()
                ?? instance.GetComponentInChildren<UnitPresentation>(true);
            if (unitPresentation == null)
            {
                Destroy(instance);
                return null;
            }
            unitPresentation.SetAutomaticDistanceUpdates(true);
            unitPresentation.SetFaction(string.Equals(state.faction, "BLUE", StringComparison.OrdinalIgnoreCase)
                ? FactionVisual.Blue
                : FactionVisual.Red);
            unitPresentation.PlayState(UnitAnimationState.Idle);
            var visual = new UnitVisual
            {
                unitId = state.unitId,
                squadId = state.squadId,
                faction = state.faction,
                root = instance,
                presentation = unitPresentation,
                targetPosition = position,
                targetRotation = instance.transform.rotation,
                alive = state.alive,
                animationIntent = string.Empty
            };
            units.Add(state.unitId, visual);
            return visual;
        }

        private ProjectileVisual EnsureProjectile(BreakthroughProjectileSnapshotDto state)
        {
            if (projectiles.TryGetValue(state.attackId, out ProjectileVisual existing))
            {
                existing.root.SetActive(true);
                return existing;
            }
            GameObject sphere = GameObject.CreatePrimitive(PrimitiveType.Sphere);
            sphere.name = "PROJECTILE_" + state.attackId;
            sphere.transform.SetParent(projectileRoot, false);
            sphere.transform.localScale = Vector3.one * 0.23f;
            Collider collider = sphere.GetComponent<Collider>();
            if (collider != null) Destroy(collider);
            Renderer renderer = sphere.GetComponent<Renderer>();
            Shader shader = Shader.Find("Universal Render Pipeline/Unlit") ?? Shader.Find("Unlit/Color");
            if (shader != null)
            {
                var material = new Material(shader);
                Color color = new Color(1f, 0.76f, 0.12f, 1f);
                if (material.HasProperty("_BaseColor")) material.SetColor("_BaseColor", color);
                if (material.HasProperty("_Color")) material.SetColor("_Color", color);
                renderer.sharedMaterial = material;
            }
            var visual = new ProjectileVisual { attackId = state.attackId, root = sphere };
            projectiles.Add(state.attackId, visual);
            return visual;
        }

        private void UpdateProjectiles()
        {
            if (latestSnapshot == null) return;
            foreach (ProjectileVisual visual in projectiles.Values)
            {
                if (visual.root == null || !visual.root.activeSelf) continue;
                if (!structures.TryGetValue(visual.sourceStructureId, out BreakthroughStructurePresenter source)
                    || !TrySquadPosition(visual.targetSquadId, out Vector3 target))
                {
                    // Never reveal a hidden target by leaving a tracking projectile visible.
                    visual.root.SetActive(false);
                    continue;
                }
                float denominator = Mathf.Max(1f, visual.hitTick - visual.launchTick);
                float ratio = Mathf.Clamp01((latestSnapshot.tick - visual.launchTick) / denominator);
                Vector3 origin = source.ProjectileOrigin;
                target.y += 0.9f;
                Vector3 point = Vector3.Lerp(origin, target, ratio);
                point.y += Mathf.Sin(ratio * Mathf.PI) * 1.1f;
                visual.root.transform.position = point;
            }
        }

        private bool TrySquadPosition(string squadId, out Vector3 position)
        {
            Vector3 total = Vector3.zero;
            int count = 0;
            foreach (UnitVisual unit in units.Values)
            {
                if (!unit.alive || unit.root == null || !unit.root.activeInHierarchy
                    || !string.Equals(unit.squadId, squadId, StringComparison.Ordinal)) continue;
                total += unit.root.transform.position;
                count += 1;
            }
            position = count > 0 ? total / count : Vector3.zero;
            return count > 0;
        }

        private Vector3 UnitWorldPosition(BreakthroughUnitSnapshotDto state)
        {
            Vector3 centre = coordinates.GameplayToWorld(state.position2D.x, state.position2D.y);
            Vector3 offset = FormationOffset(state.formationIndex);
            return centre + Quaternion.Euler(0f, state.facing, 0f) * offset;
        }

        private GameObject PrefabForRole(string role)
        {
            switch (role)
            {
                case "infantry": return infantryPrefab;
                case "spearman": return spearmanPrefab;
                case "archer": return archerPrefab;
                case "shield": return shieldPrefab;
                default: return infantryPrefab;
            }
        }

        private static void ApplyAnimation(UnitVisual visual, BreakthroughUnitSnapshotDto state)
        {
            string intent = state.animationIntent ?? state.order ?? state.state ?? "IDLE";
            if (string.Equals(intent, visual.animationIntent, StringComparison.OrdinalIgnoreCase)) return;
            visual.animationIntent = intent;
            if (!state.alive) visual.presentation.PlayDeath();
            else if (intent.IndexOf("MOVE", StringComparison.OrdinalIgnoreCase) >= 0
                     || intent.IndexOf("PURSUE", StringComparison.OrdinalIgnoreCase) >= 0)
                visual.presentation.SetMoveSpeed(0.82f);
            else if (intent.IndexOf("ATTACK", StringComparison.OrdinalIgnoreCase) >= 0)
                visual.presentation.PlayAttack();
            else visual.presentation.SetMoveSpeed(0f);
        }

        private static Vector3 FormationOffset(int index)
        {
            switch (Mathf.Abs(index) % 6)
            {
                case 0: return new Vector3(-0.34f, 0f, 0.32f);
                case 1: return new Vector3(0f, 0f, 0.32f);
                case 2: return new Vector3(0.34f, 0f, 0.32f);
                case 3: return new Vector3(-0.34f, 0f, -0.24f);
                case 4: return new Vector3(0f, 0f, -0.24f);
                default: return new Vector3(0.34f, 0f, -0.24f);
            }
        }

        private Transform EnsureRoot(Transform current, string name)
        {
            if (current != null) return current;
            var root = new GameObject(name);
            root.transform.SetParent(transform, false);
            return root.transform;
        }
    }
}
