import QtQuick
import Quickshell
import Quickshell.Io
import qs.Commons
import qs.Commons as Commons
import qs.Ui

BarWidget {
  id: root
  moduleName: "vitalctl.pod"

  property bool popupOpen: false
  property string statusPath: defaultStatusPath()
  property bool powered: false
  property int level: 0
  property string side: "solo"
  property bool schedulePaused: false
  property string awayUntilIso: ""
  property string activeAlertTitle: ""
  property string activeProfile: "weekday"
  property var activePoint: null
  property var nextPoint: null
  property var whoopGlance: null
  property var checklistGlance: null
  property string updatedAtIso: ""
  property bool statusStale: false
  property string statusError: ""
  property int pendingScrollDelta: 0

  readonly property string baseUrl: {
    var host = Quickshell.env("VITALCTL_HOST") || "127.0.0.1"
    if (host === "0.0.0.0") host = "127.0.0.1"
    var port = Quickshell.env("VITALCTL_PORT") || "4789"
    return "http://" + host + ":" + port
  }

  readonly property bool awayActive: {
    if (!awayUntilIso) return false
    var ts = Date.parse(awayUntilIso)
    return !isNaN(ts) && ts > Date.now()
  }

  readonly property string thermalKind: {
    if (statusError !== "" || statusStale || activeAlertTitle !== "") return "warn"
    if (!powered) return (schedulePaused || awayActive) ? "paused" : "off"
    if (level <= -8) return "cool"
    if (level >= 8) return "warm"
    return (schedulePaused || awayActive) ? "paused" : "neutral"
  }

  readonly property color pillTint: {
    if (thermalKind === "warn") return "#fb7185"
    if (thermalKind === "cool") return "#22d3ee"
    if (thermalKind === "warm") return "#fb7185"
    if (thermalKind === "paused") return "#f59e0b"
    return root.bar ? root.bar.foreground : Commons.Color.foreground
  }

  Commons.Translations {
    id: strings
    directory: Qt.resolvedUrl("i18n")
  }

  function defaultStatusPath() {
    var overridePath = Quickshell.env("VITALCTL_STATUS_FILE")
    if (overridePath && overridePath.length > 0) return overridePath
    var home = Quickshell.env("HOME")
    return (home ? home : "") + "/Health/strap/status.json"
  }

  function sanitizeText(raw, maxLen) {
    var text = String(raw === undefined || raw === null ? "" : raw)
    text = text.replace(/[<>]/g, "").trim()
    return text.slice(0, maxLen || 120)
  }

  function levelToF(lvl) {
    var clamped = Math.max(-100, Math.min(100, Number(lvl) || 0))
    return Math.round((82.5 + (clamped / 100.0) * 27.5) * 10) / 10
  }

  function formatLevel(lvl) {
    var rounded = Math.round(Number(lvl) || 0)
    return (rounded > 0 ? "+" : "") + rounded
  }

  function checkStaleness() {
    if (!root.updatedAtIso) {
      root.statusStale = true
      return
    }
    var ts = Date.parse(root.updatedAtIso)
    if (isNaN(ts)) {
      root.statusStale = true
      return
    }
    root.statusStale = (Date.now() - ts) > 120000
  }

  function close() {
    popupOpen = false
  }

  function applyStatus(text) {
    if (!text || text.trim() === "") {
      root.statusStale = true
      return
    }
    try {
      var data = JSON.parse(text)
      root.powered = data.powered === true
      root.level = Math.max(-100, Math.min(100, Math.round(Number(data.level) || 0)))
      var nextSide = String(data.side || "solo")
      root.side = (nextSide === "left" || nextSide === "right" || nextSide === "solo") ? nextSide : "solo"
      root.schedulePaused = data.schedulePaused === true
      root.awayUntilIso = sanitizeText(data.awayUntil || "", 40)
      root.activeAlertTitle = (data.activeAlert && typeof data.activeAlert === "object")
        ? sanitizeText(data.activeAlert.title || "", 120)
        : ""
      root.activeProfile = sanitizeText(data.profile || "weekday", 24)
      root.updatedAtIso = sanitizeText(data.updatedAt || "", 40)
      root.statusError = data.error ? sanitizeText(data.error, 140) : ""

      if (data.activePoint && typeof data.activePoint === "object") {
        root.activePoint = {
          time: sanitizeText(data.activePoint.time, 10),
          level: Math.max(-100, Math.min(100, Math.round(Number(data.activePoint.level) || 0))),
          label: sanitizeText(data.activePoint.label || "", 60)
        }
      } else {
        root.activePoint = null
      }

      if (data.nextPoint && typeof data.nextPoint === "object") {
        root.nextPoint = {
          time: sanitizeText(data.nextPoint.time, 10),
          level: Math.max(-100, Math.min(100, Math.round(Number(data.nextPoint.level) || 0))),
          label: sanitizeText(data.nextPoint.label || "", 60)
        }
      } else {
        root.nextPoint = null
      }

      if (data.whoop && typeof data.whoop === "object") {
        root.whoopGlance = {
          date: sanitizeText(data.whoop.date || "", 20),
          recovery: data.whoop.recovery !== null && data.whoop.recovery !== undefined ? Math.round(Number(data.whoop.recovery)) : null,
          hrv: data.whoop.hrv !== null && data.whoop.hrv !== undefined ? Math.round(Number(data.whoop.hrv)) : null
        }
      } else {
        root.whoopGlance = null
      }

      if (data.checklist && typeof data.checklist === "object") {
        var rawRemaining = Array.isArray(data.checklist.remaining) ? data.checklist.remaining : []
        var bounded = []
        for (var i = 0; i < Math.min(rawRemaining.length, 6); i++) {
          var entry = rawRemaining[i]
          if (entry && Number.isFinite(Number(entry.id))) {
            bounded.push({
              id: Number(entry.id),
              name: sanitizeText(entry.name || "", 64)
            })
          }
        }
        root.checklistGlance = {
          date: sanitizeText(data.checklist.date || "", 16),
          completed: Math.max(0, Math.round(Number(data.checklist.completed) || 0)),
          total: Math.max(0, Math.round(Number(data.checklist.total) || 0)),
          remaining: bounded
        }
      } else {
        root.checklistGlance = null
      }

      root.checkStaleness()
    } catch (err) {
      root.statusError = "status unreadable"
    }
  }

  function reloadStatus() {
    statusFile.reload()
  }

  function flushScrollNudge() {
    var delta = root.pendingScrollDelta
    root.pendingScrollDelta = 0
    if (delta === 0) return
    var xhr = new XMLHttpRequest()
    xhr.open("POST", root.baseUrl + "/api/pod/nudge")
    xhr.setRequestHeader("Content-Type", "application/json")
    xhr.onreadystatechange = function() {
      if (xhr.readyState === XMLHttpRequest.DONE) {
        if (xhr.status < 200 || xhr.status >= 300) {
          root.statusError = xhr.status === 0 ? strings.t("daemonOffline") : strings.t("requestError").arg(xhr.status)
        } else {
          root.statusError = ""
        }
        root.reloadStatus()
      }
    }
    xhr.send(JSON.stringify({ delta: delta }))
  }

  implicitWidth: button.implicitWidth
  implicitHeight: button.implicitHeight

  FileView {
    id: statusFile
    path: root.statusPath
    watchChanges: true
    printErrors: false
    onFileChanged: statusFile.reload()
    onLoaded: root.applyStatus(text())
  }

  Timer {
    id: scrollDebounce
    interval: 250
    repeat: false
    onTriggered: root.flushScrollNudge()
  }

  Timer {
    id: stalenessCheck
    interval: 60000
    running: true
    repeat: true
    onTriggered: root.checkStaleness()
  }

  BarIconButton {
    id: button
    anchors.fill: parent
    bar: root.bar
    labelText: {
      if (root.statusError !== "" || root.statusStale || root.activeAlertTitle !== "") return strings.t("barStale")
      if (!root.powered) return root.awayActive ? strings.t("barAway") : strings.t("barOff")
      var tempRounded = Math.round(root.levelToF(root.level))
      return root.formatLevel(root.level) + " · " + tempRounded + "°"
    }
    tooltipText: {
      if (root.statusError !== "") return strings.t("tooltipError").arg(root.statusError)
      if (root.activeAlertTitle !== "") return strings.t("tooltipAlert").arg(root.activeAlertTitle)
      if (root.statusStale) return strings.t("tooltipStale")
      var statusWord = root.powered
        ? (root.formatLevel(root.level) + " (" + root.levelToF(root.level) + "°F)")
        : (root.awayActive ? strings.t("stateAway") : strings.t("stateOff"))
      var detail = root.awayActive
        ? strings.t("stateAway")
        : root.schedulePaused
          ? strings.t("statePaused")
          : (root.nextPoint ? strings.t("scheduleNext").arg(root.nextPoint.time).arg(root.formatLevel(root.nextPoint.level)) : root.activeProfile)
      return strings.t("tooltipStatus").arg(root.side).arg(statusWord).arg(detail)
    }
    active: root.thermalKind !== "off" && root.thermalKind !== "neutral"
    useActiveColor: true
    activeColor: root.pillTint
    iconComponent: brandIcon
    onPressed: function(mouseButton) {
      if (mouseButton === Qt.LeftButton) {
        root.popupOpen = !root.popupOpen
        if (root.popupOpen) root.reloadStatus()
      }
    }

    WheelHandler {
      acceptedDevices: PointerDevice.Mouse | PointerDevice.TouchPad
      onWheel: function(event) {
        if (event.angleDelta.y === 0) {
          event.accepted = false
          return
        }
        var step = event.angleDelta.y > 0 ? 2 : -2
        root.pendingScrollDelta = Math.max(-20, Math.min(20, root.pendingScrollDelta + step))
        root.level = Math.max(-100, Math.min(100, root.level + step))
        root.powered = true
        scrollDebounce.restart()
        event.accepted = true
      }
    }
  }

  Component {
    id: brandIcon
    Image {
      width: 16
      height: 16
      source: Qt.resolvedUrl("icon.svg")
      sourceSize.width: 64
      sourceSize.height: 64
      fillMode: Image.PreserveAspectFit
      smooth: true
    }
  }

  Loader {
    id: popupLoader
    active: true
    source: Qt.resolvedUrl("PopupCard.qml")
    onLoaded: {
      popupLoader.item.bar = root.bar
      popupLoader.item.anchorItem = button
      popupLoader.item.hostWidget = root
    }
  }
}
