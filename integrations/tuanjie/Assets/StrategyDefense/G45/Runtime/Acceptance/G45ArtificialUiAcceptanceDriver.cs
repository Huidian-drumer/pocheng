using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using UnityEngine;
using UnityEngine.UI;

namespace StrategyDefense.G45
{
    /// <summary>
    /// Command-line-only acceptance evidence driver. Every gameplay mutation goes
    /// through an actual Chinese HUD Button.onClick and/or the same 3D raycast path
    /// used by G45GameplayBridgeClient. It never calls the HTTP sidecar directly.
    /// Its evidence is explicitly labelled ARTIFICIAL_UI_DRIVEN and must never be
    /// represented as a human manual playtest.
    /// </summary>
    public sealed class G45ArtificialUiAcceptanceDriver : MonoBehaviour
    {
        [Serializable]
        private sealed class AcceptanceDocument
        {
            public string task = "V1_G45_FRONTIER_VILLAGE_3D_MAP_AND_DEPLOYMENT_INTEGRATION";
            public string mode = "ARTIFICIAL_UI_DRIVEN";
            public string commandLineFlag = "-g45AutomatedAcceptance";
            public string startedAt;
            public string completedAt;
            public bool completed;
            public bool overallPass;
            public string sceneConnection = "Chinese HUD -> Button.onClick / 3D raycast -> G45 bridge -> TypeScript Simulation -> read-only snapshot -> 3D presentation";
            public string disclaimer = "Tool-driven real Player UI acceptance. This is not USER_MANUAL_PLAYTEST.";
            public List<AcceptancePathRecord> paths = new List<AcceptancePathRecord>();
            public List<string> screenshots = new List<string>();
            public List<string> fatalErrors = new List<string>();
        }

        [Serializable]
        private sealed class AcceptancePathRecord
        {
            public string pathId;
            public string intendedFlow;
            public string startedAt;
            public string completedAt;
            public string matchId;
            public string resultReason = "NOT_REACHED";
            public string status = "RUNNING";
            public bool passed;
            public bool usedActualChineseHudButtons = true;
            public bool usedLive3DRaycastPath = true;
            public int hudButtonInvocations;
            public int worldRaycastInvocations;
            public List<string> milestones = new List<string>();
            public List<string> errors = new List<string>();
        }

        private static readonly Vector2[] DeploymentOffsets =
        {
            new Vector2(0f, 0f),
            new Vector2(0f, -36f),
            new Vector2(-31f, -18f),
            new Vector2(31f, 18f),
            new Vector2(0f, 36f),
            new Vector2(-31f, 18f),
            new Vector2(31f, -18f)
        };

        private readonly AcceptanceDocument document = new AcceptanceDocument();
        private G45GameplayBridgeClient bridge;
        private G45ChineseHud hud;
        private G45RuntimeEvidence evidence;
        private G45CameraController cameraController;
        private G45MapCoordinateAdapter coordinates;
        private AcceptancePathRecord currentPath;
        private bool lastWaitSucceeded;
        private bool runFinished;

        [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)]
        private static void CreateWhenExplicitlyRequested()
        {
            if (!AutomatedAcceptanceRequested()) return;
            if (FindObjectOfType<G45ArtificialUiAcceptanceDriver>() != null) return;
            GameObject driver = new GameObject("G45 ARTIFICIAL_UI_DRIVEN Acceptance");
            DontDestroyOnLoad(driver);
            driver.AddComponent<G45ArtificialUiAcceptanceDriver>();
        }

        public static bool AutomatedAcceptanceRequested()
        {
            return Environment.GetCommandLineArgs().Any(argument =>
                string.Equals(argument, "-g45AutomatedAcceptance", StringComparison.OrdinalIgnoreCase));
        }

        private IEnumerator Start()
        {
            document.startedAt = DateTime.Now.ToString("O");
            yield return ResolveRuntime(45f);
            if (bridge == null || hud == null || evidence == null || cameraController == null || coordinates == null)
            {
                FailFatal("G45 runtime components were not available within 45 seconds.");
                FinishAndExit();
                yield break;
            }

            yield return WaitFor(
                () => bridge.Connected && bridge.Snapshot != null && bridge.Snapshot.halfPhase == "PREPARATION",
                45f,
                "实时桥连接且进入战前准备");
            if (!lastWaitSucceeded)
            {
                FailFatal("The local gameplay bridge did not expose a PREPARATION snapshot.");
                FinishAndExit();
                yield break;
            }

            SaveDocument();
            yield return CaptureInitialArtEvidence();

            yield return RunPathA();
            FinalizeInterruptedPath();
            yield return PrepareNextRun();
            if (document.fatalErrors.Count > 0)
            {
                FinishAndExit();
                yield break;
            }
            yield return RunPathB();
            FinalizeInterruptedPath();
            yield return PrepareNextRun();
            if (document.fatalErrors.Count > 0)
            {
                FinishAndExit();
                yield break;
            }
            yield return RunPathC();
            FinalizeInterruptedPath();

            document.completed = true;
            document.completedAt = DateTime.Now.ToString("O");
            document.overallPass = document.fatalErrors.Count == 0
                && document.paths.Count == 3
                && document.paths.All(path => path.passed);
            SaveDocument();
            yield return new WaitForSecondsRealtime(1.25f);
            FinishAndExit();
        }

        private IEnumerator ResolveRuntime(float timeoutSeconds)
        {
            float deadline = Time.realtimeSinceStartup + timeoutSeconds;
            while (Time.realtimeSinceStartup < deadline)
            {
                bridge = bridge != null ? bridge : FindObjectOfType<G45GameplayBridgeClient>();
                hud = hud != null ? hud : FindObjectOfType<G45ChineseHud>();
                evidence = evidence != null ? evidence : FindObjectOfType<G45RuntimeEvidence>();
                cameraController = cameraController != null ? cameraController : FindObjectOfType<G45CameraController>();
                coordinates = coordinates != null ? coordinates : FindObjectOfType<G45MapCoordinateAdapter>();
                if (bridge != null && hud != null && evidence != null && cameraController != null && coordinates != null)
                    yield break;
                yield return null;
            }
        }

        private IEnumerator CaptureInitialArtEvidence()
        {
            cameraController.ShowOverview();
            yield return new WaitForSecondsRealtime(0.5f);
            yield return CaptureArt(1);

            FocusGameplay(755f, 505f, 12f);
            yield return new WaitForSecondsRealtime(0.35f);
            yield return CaptureArt(2);

            FocusGameplay(765f, 530f, 17f);
            yield return new WaitForSecondsRealtime(0.35f);
            yield return CaptureArt(3);

            FocusGameplay(750f, 650f, 12f);
            yield return new WaitForSecondsRealtime(0.35f);
            yield return CaptureArt(4);

            FocusGameplay(305f, 190f, 13f);
            yield return new WaitForSecondsRealtime(0.35f);
            yield return CaptureArt(5);
            cameraController.ReturnHome();
        }

        private IEnumerator RunPathA()
        {
            currentPath = BeginPath(
                "PATH_A",
                "北侧出盾兵 -> 弓兵 -> 兵营 -> 指挥所");
            yield return StartCombat();
            if (!PathCanContinue()) yield break;

            cameraController.ShowOverview();
            yield return new WaitForSecondsRealtime(0.45f);
            yield return CaptureGameplay(1);
            cameraController.ReturnHome();

            yield return VerifyIllegalDeploymentRejected();
            if (!PathCanContinue()) yield break;

            yield return DeployRoleAt("shield", "NORTH_RALLY");
            if (!PathCanContinue()) yield break;
            yield return DeployRoleAt("archer", "NORTH_RALLY");
            if (!PathCanContinue()) yield break;

            FocusGameplay(500f, 145f, 13f);
            yield return new WaitForSecondsRealtime(0.45f);
            yield return CaptureGameplay(2);

            yield return DeployAllRemaining(new[] { "WEST_RALLY", "NORTH_RALLY" });
            if (!PathCanContinue()) yield break;

            yield return WaitFor(HasAutomaticCombat, 180f, "自动接敌并进入攻击状态");
            if (lastWaitSucceeded)
            {
                FocusFirstBlueCombatUnit(11.5f);
                yield return new WaitForSecondsRealtime(0.35f);
                yield return CaptureGameplay(5);
            }
            else AddPathError("PATH A did not expose an ATTACKING unit within 180 seconds.");

            yield return WaitFor(() => ObjectiveIsBeingTaken("BARRACKS"), 220f, "兵营发生争夺或被我方占领");
            if (lastWaitSucceeded)
            {
                FocusObjective("BARRACKS", 11.5f);
                yield return new WaitForSecondsRealtime(0.35f);
                yield return CaptureGameplay(4);
                yield return CaptureArt(6);
            }
            else AddPathError("PATH A did not reach the Barracks capture state.");

            yield return WaitFor(CommandFightReached, 260f, "部队继续前往指挥所");
            if (!lastWaitSucceeded) AddPathError("PATH A did not reach the Command fight.");
            yield return WaitForResultAndClosePath(480f);
        }

        private IEnumerator RunPathB()
        {
            currentPath = BeginPath(
                "PATH_B",
                "西侧先投放 -> 北侧保留兵力后续投入 -> 两方向进攻");
            yield return StartCombat();
            if (!PathCanContinue()) yield break;

            yield return DeployRoleAt("infantry", "WEST_RALLY");
            yield return DeployRoleAt("archer", "WEST_RALLY");
            yield return DeployRoleAt("spearman", "WEST_RALLY");
            if (!PathCanContinue()) yield break;
            AddMilestone("西侧先遣三队完成真实部署，保留北侧后备兵力。" );
            yield return new WaitForSecondsRealtime(4f);

            yield return DeployRoleAt("shield", "NORTH_RALLY");
            yield return DeployRoleAt("infantry", "NORTH_RALLY");
            yield return DeployRoleAt("archer", "NORTH_RALLY");
            if (!PathCanContinue()) yield break;

            yield return WaitFor(HasTwoDirectionTasks, 20f, "北/西两方向任务同时存在");
            if (lastWaitSucceeded)
            {
                cameraController.ShowOverview();
                yield return new WaitForSecondsRealtime(0.45f);
                yield return CaptureGameplay(3);
                cameraController.ReturnHome();
            }
            else AddPathError("PATH B did not preserve two distinct direction objectives.");

            yield return WaitFor(CommandFightReached, 300f, "双方向部队汇入指挥所阶段");
            if (!lastWaitSucceeded) AddPathError("PATH B did not reach the Command fight.");
            yield return WaitForResultAndClosePath(480f);
        }

        private IEnumerator RunPathC()
        {
            currentPath = BeginPath(
                "PATH_C",
                "正常出兵 -> 使用一次集结 -> 切换到工坊 -> 最终指挥所");
            yield return StartCombat();
            if (!PathCanContinue()) yield break;

            yield return DeployRoleAt("shield", "NORTH_RALLY");
            yield return DeployRoleAt("archer", "NORTH_RALLY");
            yield return DeployRoleAt("infantry", "WEST_RALLY");
            yield return DeployRoleAt("spearman", "WEST_RALLY");
            if (!PathCanContinue()) yield break;

            if (!ClickHudButton("Button 集结"))
            {
                AddPathError("The actual 集结 Button could not be invoked.");
                yield break;
            }
            yield return WaitFor(
                () => bridge.Snapshot != null && bridge.Snapshot.deployment != null
                    && bridge.Snapshot.deployment.mode == "RALLY_TARGET",
                12f,
                "集结按钮进入目标选择状态");
            if (!lastWaitSucceeded)
            {
                AddPathError("Rally target selection was not entered.");
                yield break;
            }

            FocusObjective("WORKSHOP", 12.5f);
            yield return new WaitForSecondsRealtime(0.35f);
            bool rallyRaycast = bridge.AcceptanceClickObjective("WORKSHOP");
            currentPath.worldRaycastInvocations += rallyRaycast ? 1 : 0;
            AddMilestone(rallyRaycast
                ? "通过实时Camera投影与Objective Collider点击工坊。"
                : "工坊Objective实时射线点击失败。" );
            if (!rallyRaycast)
            {
                AddPathError("The Workshop objective could not be clicked through HandleWorldClick.");
                yield break;
            }

            yield return WaitFor(RallyRedirectedToWorkshop, 25f, "集结被Gameplay接受并改向工坊");
            if (!lastWaitSucceeded)
            {
                AddPathError("The authoritative snapshot did not consume Rally and assign Workshop.");
                yield break;
            }
            yield return CaptureGameplay(6);

            yield return DeployAllRemaining(new[] { "NORTH_RALLY", "WEST_RALLY" });
            if (!PathCanContinue()) yield break;

            yield return WaitFor(CommandFightReached, 320f, "集结任务完成后进入指挥所决战");
            if (lastWaitSucceeded)
            {
                FocusObjective("COMMAND", 11f);
                yield return new WaitForSecondsRealtime(0.4f);
                yield return CaptureGameplay(7);
            }
            else AddPathError("PATH C did not reach the Command fight after Rally.");

            yield return WaitFor(
                () => bridge.Snapshot != null && bridge.Snapshot.halfPhase == "RESULT",
                480f,
                "Gameplay权威产生本场结果");
            if (lastWaitSucceeded)
            {
                cameraController.ReturnHome();
                yield return new WaitForSecondsRealtime(0.5f);
                yield return CaptureGameplay(8);
            }
            else AddPathError("PATH C did not reach RESULT within the acceptance timeout.");
            CloseCurrentPathFromSnapshot();
        }

        private IEnumerator StartCombat()
        {
            string beforeMatch = bridge.Snapshot != null ? bridge.Snapshot.matchId : string.Empty;
            currentPath.matchId = beforeMatch;
            if (!ClickHudButton("Button 开始进攻"))
            {
                AddPathError("The actual 开始进攻 Button was not active/interactable.");
                yield break;
            }
            yield return WaitFor(
                () => bridge.Snapshot != null && bridge.Snapshot.halfPhase == "COMBAT",
                15f,
                "通过开始进攻按钮进入COMBAT");
            if (!lastWaitSucceeded) AddPathError("The gameplay core did not enter COMBAT after the HUD click.");
        }

        private IEnumerator DeployRoleAt(string role, string rallyId)
        {
            if (!PathCanContinue()) yield break;
            G45GameplaySnapshotDto before = bridge.Snapshot;
            int reserveBefore = before != null && before.remainingDeploymentRoster != null
                ? before.remainingDeploymentRoster.Length
                : -1;
            string roleButton = "Button " + ChineseRole(role);
            if (!ClickHudButton(roleButton))
            {
                AddPathError("Role button unavailable: " + roleButton);
                yield break;
            }
            yield return WaitFor(
                () => bridge.Snapshot != null && bridge.Snapshot.deployment != null
                    && bridge.Snapshot.deployment.selectedRole == role,
                8f,
                "选择兵种 " + ChineseRole(role));
            if (!lastWaitSucceeded)
            {
                AddPathError("The selected role was not acknowledged: " + role);
                yield break;
            }

            G45DeploymentZoneDto zone = ActiveZone(rallyId);
            if (zone == null || zone.center == null)
            {
                AddPathError("Active deployment zone missing: " + rallyId);
                yield break;
            }
            FocusGameplay(zone.center.x, zone.center.y, 13f);
            yield return new WaitForSecondsRealtime(0.3f);
            Vector2 offset = default;
            bool openPointFound = false;
            float searchDeadline = Time.realtimeSinceStartup + 4f;
            while (!openPointFound && Time.realtimeSinceStartup < searchDeadline)
            {
                openPointFound = TryFindOpenDeploymentOffset(zone, role, out offset);
                if (!openPointFound) yield return new WaitForSecondsRealtime(0.1f);
            }
            if (!openPointFound)
            {
                AddPathError("No collision-free acceptance point was available in " + rallyId + ".");
                yield break;
            }
            float gameX = zone.center.x + offset.x;
            float gameY = zone.center.y + offset.y;
            bool clicked = bridge.AcceptanceClickGameplayPoint(gameX, gameY);
            currentPath.worldRaycastInvocations += clicked ? 1 : 0;
            AddMilestone(clicked
                ? "通过实时Camera投影和3D Raycast在" + rallyId + "投放" + ChineseRole(role) + "。"
                : rallyId + "的3D Raycast投放失败。" );
            if (!clicked)
            {
                AddPathError("HandleWorldClick was not reached for " + rallyId + ".");
                yield break;
            }
            yield return WaitFor(
                () => bridge.Snapshot != null && bridge.Snapshot.remainingDeploymentRoster != null
                    && bridge.Snapshot.remainingDeploymentRoster.Length < reserveBefore,
                10f,
                ChineseRole(role) + "真实Spawn并减少待出战队数");
            if (!lastWaitSucceeded)
                AddPathError("Deployment was not accepted for " + role + " at " + rallyId + ".");
        }

        private IEnumerator VerifyIllegalDeploymentRejected()
        {
            if (!ClickHudButton("Button 步兵"))
            {
                AddPathError("The Infantry button was unavailable for the illegal-deployment check.");
                yield break;
            }
            yield return WaitFor(
                () => bridge.Snapshot != null && bridge.Snapshot.deployment != null
                    && bridge.Snapshot.deployment.selectedRole == "infantry",
                8f,
                "非法投放复核前选择步兵");
            if (!lastWaitSucceeded)
            {
                AddPathError("The gameplay core did not acknowledge Infantry before the illegal-deployment check.");
                yield break;
            }

            int reserveBefore = bridge.Snapshot.remainingDeploymentRoster != null
                ? bridge.Snapshot.remainingDeploymentRoster.Length
                : -1;
            FocusGameplay(755f, 505f, 13f);
            yield return new WaitForSecondsRealtime(0.3f);
            bool clicked = bridge.AcceptanceClickGameplayPoint(755f, 505f);
            currentPath.worldRaycastInvocations += clicked ? 1 : 0;
            yield return new WaitForSecondsRealtime(1.0f);
            int reserveAfter = bridge.Snapshot != null && bridge.Snapshot.remainingDeploymentRoster != null
                ? bridge.Snapshot.remainingDeploymentRoster.Length
                : -2;
            bool selectionPreserved = bridge.Snapshot != null
                && bridge.Snapshot.deployment != null
                && bridge.Snapshot.deployment.selectedRole == "infantry";
            if (!clicked || reserveAfter != reserveBefore || !selectionPreserved)
            {
                AddPathError("Illegal 3D deployment changed authoritative roster or selection state.");
                yield break;
            }
            AddMilestone("通过真实3D Raycast点击指挥所附近非法区域；Gameplay roster未减少，兵种选择保持。" );
            cameraController.ReturnHome();
        }

        private IEnumerator DeployAllRemaining(string[] rallyOrder)
        {
            int safety = 0;
            while (bridge.Snapshot != null
                   && bridge.Snapshot.remainingDeploymentRoster != null
                   && bridge.Snapshot.remainingDeploymentRoster.Length > 0
                   && safety < 8
                   && PathCanContinue())
            {
                G45RosterEntryDto next = bridge.Snapshot.remainingDeploymentRoster[0];
                string rally = rallyOrder[safety % rallyOrder.Length];
                yield return DeployRoleAt(next.role, rally);
                safety += 1;
            }
            if (bridge.Snapshot != null && bridge.Snapshot.remainingDeploymentRoster != null
                && bridge.Snapshot.remainingDeploymentRoster.Length > 0)
                AddPathError("Not all intended reserve squads could be deployed.");
        }

        private IEnumerator PrepareNextRun()
        {
            if (bridge == null || bridge.Snapshot == null) yield break;
            string previousMatch = bridge.Snapshot.matchId;
            bool clicked;
            if (bridge.Snapshot.halfPhase == "RESULT")
            {
                clicked = ClickHudButton("Button 再来一局");
            }
            else
            {
                clicked = ClickHudButton("Button 更多");
                yield return null;
                clicked = clicked && ClickHudButton("Button 重新开始");
            }
            if (!clicked)
            {
                FailFatal("A real HUD restart control could not be invoked between paths.");
                yield break;
            }
            yield return WaitFor(
                () => bridge.Snapshot != null
                    && bridge.Snapshot.halfPhase == "PREPARATION"
                    && !string.Equals(bridge.Snapshot.matchId, previousMatch, StringComparison.Ordinal),
                18f,
                "通过真实中文UI重新开始并获得干净Match");
            if (!lastWaitSucceeded) FailFatal("Restart did not produce a clean PREPARATION match.");
        }

        private IEnumerator WaitForResultAndClosePath(float timeoutSeconds)
        {
            yield return WaitFor(
                () => bridge.Snapshot != null && bridge.Snapshot.halfPhase == "RESULT",
                timeoutSeconds,
                "Gameplay权威产生本场结果");
            if (!lastWaitSucceeded) AddPathError(currentPath.pathId + " did not reach RESULT within the acceptance timeout.");
            CloseCurrentPathFromSnapshot();
        }

        private IEnumerator WaitFor(Func<bool> condition, float timeoutSeconds, string milestone)
        {
            lastWaitSucceeded = false;
            float deadline = Time.realtimeSinceStartup + timeoutSeconds;
            while (Time.realtimeSinceStartup < deadline)
            {
                bool passed = false;
                try { passed = condition(); }
                catch (Exception exception)
                {
                    Debug.LogWarning("G45 acceptance condition error: " + exception.Message);
                }
                if (passed)
                {
                    lastWaitSucceeded = true;
                    AddMilestone("PASS · " + milestone + SnapshotSuffix());
                    yield break;
                }
                yield return null;
            }
            AddMilestone("TIMEOUT · " + milestone + SnapshotSuffix());
        }

        private bool ClickHudButton(string gameObjectName)
        {
            Button button = FindObjectsOfType<Button>(true)
                .FirstOrDefault(candidate => candidate != null
                    && candidate.gameObject.scene.IsValid()
                    && candidate.gameObject.activeInHierarchy
                    && candidate.gameObject.name == gameObjectName);
            if (button == null || !button.interactable)
            {
                AddMilestone("HUD_BUTTON_UNAVAILABLE · " + gameObjectName);
                return false;
            }
            button.onClick.Invoke();
            if (currentPath != null) currentPath.hudButtonInvocations += 1;
            AddMilestone("HUD_BUTTON_ONCLICK · " + gameObjectName);
            return true;
        }

        private bool HasAutomaticCombat()
        {
            return bridge.Snapshot != null && bridge.Snapshot.units != null
                && bridge.Snapshot.units.Any(unit => unit != null && unit.alive && unit.order == "ATTACKING");
        }

        private bool ObjectiveIsBeingTaken(string objectiveId)
        {
            G45ObjectiveDto objective = Objective(objectiveId);
            return objective != null
                && (objective.contested || objective.captureProgress > 0.02f || objective.owner == "BLUE");
        }

        private bool HasTwoDirectionTasks()
        {
            return bridge.Snapshot != null && bridge.Snapshot.rally != null
                && bridge.Snapshot.rally.squadTasks != null
                && bridge.Snapshot.rally.squadTasks
                    .Where(task => task != null && !string.IsNullOrEmpty(task.objectiveId))
                    .Select(task => task.objectiveId)
                    .Distinct()
                    .Count() >= 2;
        }

        private bool RallyRedirectedToWorkshop()
        {
            return bridge.Snapshot != null && bridge.Snapshot.rally != null
                && bridge.Snapshot.rally.remaining == 0
                && bridge.Snapshot.rally.squadTasks != null
                && bridge.Snapshot.rally.squadTasks.Any(task => task != null && task.objectiveId == "WORKSHOP");
        }

        private bool CommandFightReached()
        {
            G45GameplaySnapshotDto snapshot = bridge.Snapshot;
            G45ObjectiveDto command = Objective("COMMAND");
            if (snapshot == null || command == null) return false;
            if (command.contested || command.captureProgress > 0.01f || command.owner == "BLUE") return true;
            if (snapshot.units == null || command.position2D == null) return false;
            float threshold = command.radius + 125f;
            return snapshot.units.Any(unit => unit != null && unit.alive && unit.faction == "BLUE"
                && unit.position2D != null && unit.currentObjective == "COMMAND"
                && Vector2.Distance(
                    new Vector2(unit.position2D.x, unit.position2D.y),
                    new Vector2(command.position2D.x, command.position2D.y)) <= threshold);
        }

        private void FocusFirstBlueCombatUnit(float orthographicSize)
        {
            G45UnitDto unit = bridge.Snapshot != null && bridge.Snapshot.units != null
                ? bridge.Snapshot.units.FirstOrDefault(candidate => candidate != null && candidate.alive
                    && candidate.faction == "BLUE" && candidate.order == "ATTACKING" && candidate.position2D != null)
                : null;
            if (unit != null) FocusGameplay(unit.position2D.x, unit.position2D.y, orthographicSize);
        }

        private void FocusObjective(string objectiveId, float orthographicSize)
        {
            G45ObjectiveDto objective = Objective(objectiveId);
            if (objective != null && objective.position2D != null)
                FocusGameplay(objective.position2D.x, objective.position2D.y, orthographicSize);
        }

        private void FocusGameplay(float gameX, float gameY, float orthographicSize)
        {
            cameraController.FocusWorldForEvidence(coordinates.GameplayToWorld(gameX, gameY), orthographicSize);
        }

        private G45ObjectiveDto Objective(string objectiveId)
        {
            G45GameplaySnapshotDto snapshot = bridge != null ? bridge.Snapshot : null;
            G45ObjectiveDto[] objectives = snapshot != null && snapshot.objectives != null
                ? snapshot.objectives
                : Array.Empty<G45ObjectiveDto>();
            return objectives.FirstOrDefault(item => item != null && item.objectiveId == objectiveId);
        }

        private G45DeploymentZoneDto ActiveZone(string rallyId)
        {
            G45GameplaySnapshotDto snapshot = bridge != null ? bridge.Snapshot : null;
            G45DeploymentZoneDto[] zones = snapshot != null && snapshot.activeDeploymentZones != null
                ? snapshot.activeDeploymentZones
                : Array.Empty<G45DeploymentZoneDto>();
            return zones.FirstOrDefault(item => item != null && item.rallyId == rallyId);
        }

        private bool TryFindOpenDeploymentOffset(G45DeploymentZoneDto zone, string role, out Vector2 offset)
        {
            G45GameplaySnapshotDto latest = bridge != null ? bridge.Snapshot : null;
            IEnumerable<G45UnitDto> units = (latest != null && latest.units != null
                    ? latest.units
                    : Array.Empty<G45UnitDto>())
                .Concat(latest != null && latest.visibleEnemyUnits != null
                    ? latest.visibleEnemyUnits
                    : Array.Empty<G45UnitDto>())
                .Where(item => item != null && item.alive && item.position2D != null)
                .GroupBy(item => string.IsNullOrEmpty(item.squadId) ? item.unitId : item.squadId)
                .Select(group => group.First());

            float candidateRadius = RoleRadius(role);
            foreach (Vector2 candidateOffset in DeploymentOffsets)
            {
                if (candidateOffset.magnitude > zone.radius) continue;
                Vector2 candidate = new Vector2(
                    zone.center.x + candidateOffset.x,
                    zone.center.y + candidateOffset.y);
                bool occupied = units.Any(item => Vector2.Distance(
                    candidate,
                    new Vector2(item.position2D.x, item.position2D.y))
                    < candidateRadius + RoleRadius(item.role) + 12f);
                if (occupied) continue;
                offset = candidateOffset;
                return true;
            }

            offset = default;
            return false;
        }

        private static float RoleRadius(string role)
        {
            switch (role)
            {
                case "archer": return 11f;
                case "shield": return 13f;
                case "infantry":
                case "spearman": return 12f;
                default: return 13f;
            }
        }

        private IEnumerator CaptureGameplay(int oneBasedIndex)
        {
            yield return evidence.CaptureGameplay(oneBasedIndex);
            string file = GameplayScreenshotName(oneBasedIndex);
            if (!document.screenshots.Contains(file)) document.screenshots.Add(file);
            AddMilestone("SCREENSHOT · " + file);
            SaveDocument();
        }

        private IEnumerator CaptureArt(int oneBasedIndex)
        {
            yield return evidence.CaptureArt(oneBasedIndex);
            string file = ArtScreenshotName(oneBasedIndex);
            if (!document.screenshots.Contains(file)) document.screenshots.Add(file);
            AddMilestone("SCREENSHOT · " + file);
            SaveDocument();
        }

        private AcceptancePathRecord BeginPath(string id, string intendedFlow)
        {
            var path = new AcceptancePathRecord
            {
                pathId = id,
                intendedFlow = intendedFlow,
                startedAt = DateTime.Now.ToString("O"),
                matchId = bridge.Snapshot != null ? bridge.Snapshot.matchId : "NOT_AVAILABLE"
            };
            document.paths.Add(path);
            SaveDocument();
            return path;
        }

        private void CloseCurrentPathFromSnapshot()
        {
            if (currentPath == null) return;
            currentPath.completedAt = DateTime.Now.ToString("O");
            G45GameplaySnapshotDto snapshot = bridge != null ? bridge.Snapshot : null;
            currentPath.resultReason = snapshot != null && snapshot.result != null
                ? snapshot.result.reason
                : "NOT_REACHED";
            currentPath.passed = currentPath.errors.Count == 0 && currentPath.resultReason == "CORE_SUCCESS";
            currentPath.status = currentPath.passed ? "PASS" : "FAIL";
            SaveDocument();
        }

        private void FinalizeInterruptedPath()
        {
            if (currentPath == null || currentPath.status != "RUNNING") return;
            currentPath.completedAt = DateTime.Now.ToString("O");
            currentPath.resultReason = bridge != null && bridge.Snapshot != null && bridge.Snapshot.result != null
                ? bridge.Snapshot.result.reason
                : "NOT_REACHED";
            if (currentPath.errors.Count == 0)
                currentPath.errors.Add("Path coroutine ended before an authoritative result was recorded.");
            currentPath.passed = false;
            currentPath.status = "FAIL";
            SaveDocument();
        }

        private bool PathCanContinue()
        {
            return currentPath != null && currentPath.errors.Count == 0 && document.fatalErrors.Count == 0;
        }

        private void AddPathError(string message)
        {
            if (currentPath != null && !currentPath.errors.Contains(message)) currentPath.errors.Add(message);
            Debug.LogError("[G45_ACCEPTANCE] " + message);
            SaveDocument();
        }

        private void FailFatal(string message)
        {
            if (!document.fatalErrors.Contains(message)) document.fatalErrors.Add(message);
            Debug.LogError("[G45_ACCEPTANCE_FATAL] " + message);
            SaveDocument();
        }

        private void AddMilestone(string message)
        {
            string line = DateTime.Now.ToString("O") + " · " + message;
            if (currentPath != null) currentPath.milestones.Add(line);
            Debug.Log("[G45_ACCEPTANCE] " + line);
        }

        private string SnapshotSuffix()
        {
            G45GameplaySnapshotDto snapshot = bridge != null ? bridge.Snapshot : null;
            return snapshot == null
                ? " · snapshot=NOT_AVAILABLE"
                : " · match=" + snapshot.matchId + " · tick=" + snapshot.tick + " · phase=" + snapshot.halfPhase;
        }

        private void SaveDocument()
        {
            if (evidence == null || string.IsNullOrEmpty(evidence.EvidenceDirectory)) return;
            try
            {
                Directory.CreateDirectory(evidence.EvidenceDirectory);
                string path = Path.Combine(evidence.EvidenceDirectory, "G45_ARTIFICIAL_UI_ACCEPTANCE.json");
                File.WriteAllText(path, JsonUtility.ToJson(document, true));
            }
            catch (Exception exception)
            {
                Debug.LogError("Unable to write G45 acceptance document: " + exception.Message);
            }
        }

        private void FinishAndExit()
        {
            if (runFinished) return;
            runFinished = true;
            if (!document.completed)
            {
                document.completedAt = DateTime.Now.ToString("O");
                document.overallPass = false;
            }
            SaveDocument();
#if UNITY_EDITOR
            UnityEditor.EditorApplication.isPlaying = false;
#else
            Application.Quit(document.overallPass ? 0 : 2);
#endif
        }

        private static string ChineseRole(string role)
        {
            switch (role)
            {
                case "infantry": return "步兵";
                case "spearman": return "长枪兵";
                case "archer": return "弓兵";
                case "shield": return "盾兵";
                default: return role;
            }
        }

        private static string GameplayScreenshotName(int index)
        {
            switch (index)
            {
                case 1: return "01_村落全景.png";
                case 2: return "02_北侧出兵.png";
                case 3: return "03_双方向推进.png";
                case 4: return "04_兵营争夺.png";
                case 5: return "05_村内自动交战.png";
                case 6: return "06_集结改向.png";
                case 7: return "07_指挥所决战.png";
                case 8: return "08_本场结果.png";
                default: return "INVALID_GAMEPLAY_SCREENSHOT";
            }
        }

        private static string ArtScreenshotName(int index)
        {
            switch (index)
            {
                case 1: return "ART_01_地图总览.png";
                case 2: return "ART_02_中央村落.png";
                case 3: return "ART_03_功能建筑.png";
                case 4: return "ART_04_道路与地表.png";
                case 5: return "ART_05_外围树林.png";
                case 6: return "ART_06_人物建筑比例.png";
                default: return "INVALID_ART_SCREENSHOT";
            }
        }
    }
}
