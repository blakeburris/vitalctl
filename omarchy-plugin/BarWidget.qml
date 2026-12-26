import QtQuick
import Quickshell
import Quickshell.Io
import qs.Commons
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
  property string statusError: ""

  function defaultStatusPath() {
    var home = Quickshell.env("HOME")
    return (home ? home : "") + "/Health/strap/status.json"
  }

  function close() {
    popupOpen = false
  }

  function applyStatus(text) {
    try {
      var data = JSON.parse(text)
      root.powered = data.powered === true
      root.level = Number(data.level || 0)
      root.side = String(data.side || "solo")
      root.schedulePaused = data.schedulePaused === true
      root.statusError = data.error ? String(data.error) : ""
    } catch (err) {
      root.statusError = "status unreadable"
    }
  }

  function reloadStatus() {
    reader.running = false
    reader.command = ["cat", root.statusPath]
    reader.running = true
  }

  implicitWidth: button.implicitWidth
  implicitHeight: button.implicitHeight

  Process {
    id: reader
    running: false
    stdout: StdioCollector {
      onStreamFinished: root.applyStatus(this.text)
    }
  }

  FileView {
    path: root.statusPath
    watchChanges: true
    printErrors: false
    onFileChanged: root.reloadStatus()
    onLoaded: root.applyStatus(text())
  }

  Timer {
    interval: 5000
    running: true
    repeat: true
    triggeredOnStart: true
    onTriggered: root.reloadStatus()
  }

  BarIconButton {
    id: button
    anchors.fill: parent
    bar: root.bar
    labelText: root.powered ? ((root.level > 0 ? "+" : "") + root.level) : "off"
    tooltipText: root.statusError ? root.statusError : ("Pod " + root.side + " " + button.labelText)
    active: root.powered
    iconComponent: brandIcon
    onPressed: function(mouseButton) {
      if (mouseButton === Qt.LeftButton) root.popupOpen = !root.popupOpen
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
