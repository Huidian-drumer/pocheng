using System;
using System.Collections.Generic;
using System.Linq;
using UnityEngine;
using UnityEngine.UI;

namespace StrategyDefense.Breakthrough
{
    /// <summary>
    /// Player-facing Chinese HUD for the isolated breakthrough sample. It emits
    /// intent callbacks only; no gameplay rule is implemented in UI code.
    /// </summary>
    public sealed class BreakthroughChineseHud : MonoBehaviour
    {
        public Text titleText;
        public Text objectiveText;
        public Text timerText;
        public Text defenderText;
        public Text remainingText;
        public Text messageText;
        public Text resultText;
        public GameObject resultPanel;
        public Button startButton;
        public Button infantryButton;
        public Button spearmanButton;
        public Button archerButton;
        public Button shieldButton;
        public Text infantryText;
        public Text spearmanText;
        public Text archerText;
        public Text shieldText;
        public Button rallyButton;
        public Text rallyText;
        public Button cancelButton;
        public Button restartButton;
        public Button returnHomeButton;
        public Button overviewButton;
        public Button moreButton;

        public Action OnStartAttack;
        public Action<string> OnRoleSelected;
        public Action OnBeginRally;
        public Action OnCancel;
        public Action OnRestart;
        public Action OnReturnHome;
        public Action OnOverview;
        public Action OnMore;

        private readonly Dictionary<string, Button> roleButtons = new Dictionary<string, Button>();
        private readonly Dictionary<string, Text> roleTexts = new Dictionary<string, Text>();
        private float messageUntil;

        private void Awake()
        {
            roleButtons["infantry"] = infantryButton;
            roleButtons["spearman"] = spearmanButton;
            roleButtons["archer"] = archerButton;
            roleButtons["shield"] = shieldButton;
            roleTexts["infantry"] = infantryText;
            roleTexts["spearman"] = spearmanText;
            roleTexts["archer"] = archerText;
            roleTexts["shield"] = shieldText;
            startButton?.onClick.AddListener(() => OnStartAttack?.Invoke());
            infantryButton?.onClick.AddListener(() => OnRoleSelected?.Invoke("infantry"));
            spearmanButton?.onClick.AddListener(() => OnRoleSelected?.Invoke("spearman"));
            archerButton?.onClick.AddListener(() => OnRoleSelected?.Invoke("archer"));
            shieldButton?.onClick.AddListener(() => OnRoleSelected?.Invoke("shield"));
            rallyButton?.onClick.AddListener(() => OnBeginRally?.Invoke());
            cancelButton?.onClick.AddListener(() => OnCancel?.Invoke());
            restartButton?.onClick.AddListener(() => OnRestart?.Invoke());
            returnHomeButton?.onClick.AddListener(() => OnReturnHome?.Invoke());
            overviewButton?.onClick.AddListener(() => OnOverview?.Invoke());
            moreButton?.onClick.AddListener(() => OnMore?.Invoke());
            if (resultPanel != null) resultPanel.SetActive(false);
        }

        private void Update()
        {
            if (messageText != null && Time.unscaledTime > messageUntil)
                messageText.text = string.Empty;
        }

        public void ApplySnapshot(
            BreakthroughGameplaySnapshotDto snapshot,
            bool connected,
            string connectionMessage)
        {
            if (titleText != null) titleText.text = "我方进攻";
            if (objectiveText != null) objectiveText.text = "摧毁敌方指挥所";
            if (defenderText != null) defenderText.text = "敌方防守";
            if (!connected || snapshot == null)
            {
                if (timerText != null) timerText.text = "正在连接";
                SetInteractive(false);
                if (!string.IsNullOrEmpty(connectionMessage)) ShowMessage(connectionMessage, 5f);
                return;
            }

            int remaining = snapshot.remainingDeploymentRoster == null
                ? 0
                : snapshot.remainingDeploymentRoster.Length;
            if (remainingText != null) remainingText.text = "待出战：" + remaining + "队";
            float seconds;
            if (snapshot.phaseTimer != null
                && string.Equals(snapshot.phaseTimer.phase, snapshot.phase, StringComparison.OrdinalIgnoreCase))
                seconds = snapshot.phaseTimer.remainingSeconds;
            else if (string.Equals(snapshot.phase, "PREPARATION", StringComparison.OrdinalIgnoreCase))
                seconds = snapshot.preparationRemainingSeconds;
            else
                seconds = snapshot.combatTimer != null ? snapshot.combatTimer.remainingSeconds : 0f;
            if (timerText != null)
            {
                int rounded = Mathf.Max(0, Mathf.CeilToInt(seconds));
                timerText.text = (snapshot.phase == "PREPARATION" ? "准备  " : string.Empty)
                    + (rounded / 60).ToString("00") + ":" + (rounded % 60).ToString("00");
            }

            foreach (string role in roleButtons.Keys.ToArray())
            {
                int count = snapshot.remainingDeploymentRoster == null
                    ? 0
                    : snapshot.remainingDeploymentRoster.Count(item =>
                        item != null && string.Equals(item.role, role, StringComparison.OrdinalIgnoreCase));
                bool selected = string.Equals(snapshot.selectedRole, role, StringComparison.OrdinalIgnoreCase);
                Text text = roleTexts[role];
                if (text != null)
                    text.text = (selected ? "已选 · " : string.Empty)
                        + RoleName(role) + "\n" + count + "队";
                Button button = roleButtons[role];
                if (button != null)
                {
                    button.interactable = count > 0 && snapshot.phase != "RESULT";
                    ColorBlock colors = button.colors;
                    colors.normalColor = selected
                        ? new Color(0.24f, 0.78f, 1f, 1f)
                        : new Color(0.09f, 0.18f, 0.27f, 0.94f);
                    colors.highlightedColor = selected
                        ? new Color(0.32f, 0.86f, 1f, 1f)
                        : new Color(0.12f, 0.42f, 0.58f, 1f);
                    button.colors = colors;
                }
            }

            int rallyRemaining = snapshot.rally != null ? snapshot.rally.remaining : 0;
            if (rallyText != null) rallyText.text = "集结\n剩余 " + rallyRemaining + " 次";
            if (rallyButton != null)
                rallyButton.interactable = snapshot.phase == "COMBAT" && rallyRemaining > 0;
            bool selecting = snapshot.rally != null
                && string.Equals(snapshot.rally.mode, "SELECTING_TARGET", StringComparison.OrdinalIgnoreCase);
            if (cancelButton != null) cancelButton.gameObject.SetActive(selecting || !string.IsNullOrEmpty(snapshot.selectedRole));
            if (startButton != null) startButton.gameObject.SetActive(snapshot.phase == "PREPARATION");

            bool hasResult = snapshot.phase == "RESULT" && snapshot.result != null;
            if (resultPanel != null)
            {
                resultPanel.SetActive(hasResult);
                if (hasResult) resultPanel.transform.SetAsLastSibling();
            }
            if (resultText != null && hasResult)
            {
                string resultName = ResultName(snapshot.result.reason);
                resultText.text = resultName
                    + "\n用时 " + FormatSeconds(snapshot.result.elapsedSeconds)
                    + "\n防御塔：" + (string.Equals(
                        snapshot.result.towerStatus,
                        "DESTROYED",
                        StringComparison.OrdinalIgnoreCase) ? "已摧毁" : "仍在运作")
                    + "\n指挥所剩余生命：" + Mathf.CeilToInt(Mathf.Max(0f, snapshot.result.coreRemainingHp))
                    + "\n我方损失 " + snapshot.result.playerSquadLosses
                    + " 队 / 敌方损失 " + snapshot.result.defenderSquadLosses + " 队";
            }
        }

        public void ShowMessage(string value, float seconds = 2.5f)
        {
            if (messageText == null) return;
            messageText.text = value ?? string.Empty;
            messageUntil = Time.unscaledTime + Mathf.Max(0.25f, seconds);
        }

        private void SetInteractive(bool value)
        {
            if (startButton != null) startButton.interactable = value;
            foreach (Button button in roleButtons.Values)
                if (button != null) button.interactable = value;
            if (rallyButton != null) rallyButton.interactable = value;
        }

        private static string RoleName(string role)
        {
            switch (role)
            {
                case "infantry": return "步兵";
                case "spearman": return "长枪兵";
                case "archer": return "弓兵";
                case "shield": return "盾兵";
                default: return "部队";
            }
        }

        private static string ResultName(string reason)
        {
            switch (reason)
            {
                case "CORE_DESTROYED": return "进攻成功";
                case "TIMEOUT": return "时间结束";
                case "FORCE_EXHAUSTED": return "部队耗尽";
                default: return "本场结束";
            }
        }

        private static string FormatSeconds(float value)
        {
            int seconds = Mathf.Max(0, Mathf.RoundToInt(value));
            return (seconds / 60).ToString("00") + ":" + (seconds % 60).ToString("00");
        }
    }
}
