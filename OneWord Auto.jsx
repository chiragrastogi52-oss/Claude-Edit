// OneWord Auto.jsx
// Applies the "ONE WORD" animation preset to every selected layer,
// with the preset's keyframes starting N frames before each layer's in-point.
//
// Install: copy into  /Applications/Adobe After Effects 2026/Scripts/ScriptUI Panels/
// then restart AE and open it from  Window > OneWord Auto.jsx  (dockable panel).
// Or run once via File > Scripts > Run Script File...

(function oneWordAuto(thisObj) {
    var SETTINGS_SECTION = "OneWordAuto";
    var DEFAULT_PRESET = "/Users/chiraggg/Downloads/EDIT/THE NUMBER GAME/Fxx Files/ONE WORD.ffx";

    function getSetting(key, fallback) {
        return app.settings.haveSetting(SETTINGS_SECTION, key)
            ? app.settings.getSetting(SETTINGS_SECTION, key) : fallback;
    }
    function saveSetting(key, val) { app.settings.saveSetting(SETTINGS_SECTION, key, String(val)); }

    function applyToSelected(presetPath, framesBefore, selectedOnly) {
        var comp = app.project.activeItem;
        if (!(comp && comp instanceof CompItem)) { alert("Open a composition first."); return; }

        var presetFile = new File(presetPath);
        if (!presetFile.exists) { alert("Preset not found:\n" + presetPath); return; }

        var targets = [];
        if (selectedOnly) {
            // Exactly the layers you selected, whatever type they are.
            var sel = comp.selectedLayers;
            for (var i = 0; i < sel.length; i++) targets.push(sel[i]);
            if (!targets.length) { alert("Select the layers first."); return; }
        } else {
            // Every text layer in the comp.
            for (var j = 1; j <= comp.numLayers; j++) {
                if (comp.layer(j) instanceof TextLayer) targets.push(comp.layer(j));
            }
            if (!targets.length) { alert("No text layers in this comp."); return; }
        }

        var frameDur = comp.frameDuration;
        var originalTime = comp.time;

        app.beginUndoGroup("OneWord Auto");
        try {
            for (var t = 0; t < targets.length; t++) {
                var layer = targets[t];
                // Snap to a whole frame so keyframes land exactly on frames.
                var startFrame = Math.round(layer.inPoint / frameDur) - framesBefore;
                var applyTime = Math.max(0, startFrame * frameDur);

                // Only this layer selected, so the preset lands on it alone.
                for (var s = 1; s <= comp.numLayers; s++) comp.layer(s).selected = false;
                layer.selected = true;

                comp.time = applyTime;
                layer.applyPreset(presetFile);
            }
            // Restore selection and playhead.
            for (var c = 1; c <= comp.numLayers; c++) comp.layer(c).selected = false;
            for (var r = 0; r < targets.length; r++) targets[r].selected = true;
            comp.time = originalTime;
        } catch (e) {
            alert("Stopped on a layer:\n" + e.toString());
        }
        app.endUndoGroup();
    }

    function buildUI(thisObj) {
        var win = (thisObj instanceof Panel) ? thisObj
            : new Window("palette", "OneWord Auto", undefined, { resizeable: true });
        win.orientation = "column";
        win.alignChildren = ["fill", "top"];
        win.spacing = 6; win.margins = 10;

        var presetGrp = win.add("group");
        presetGrp.add("statictext", undefined, "Preset:");
        var presetTxt = presetGrp.add("edittext", undefined, getSetting("preset", DEFAULT_PRESET));
        presetTxt.characters = 22;
        var browseBtn = presetGrp.add("button", undefined, "...");
        browseBtn.preferredSize = [28, 22];

        var frameGrp = win.add("group");
        frameGrp.add("statictext", undefined, "Frames before layer:");
        var framesTxt = frameGrp.add("edittext", undefined, getSetting("frames", "4"));
        framesTxt.characters = 4;

        var selOnlyChk = win.add("checkbox", undefined, "Selected Layers");
        selOnlyChk.value = getSetting("selectedOnly", "true") === "true";
        selOnlyChk.helpTip = "On: only the layers you selected.\nOff: every text layer in the comp.";

        var applyBtn = win.add("button", undefined, "Apply ONE WORD");
        applyBtn.preferredSize.height = 32;

        browseBtn.onClick = function () {
            var f = File.openDialog("Choose the ONE WORD preset", "*.ffx");
            if (f) { presetTxt.text = f.fsName; saveSetting("preset", f.fsName); }
        };
        presetTxt.onChange = function () { saveSetting("preset", presetTxt.text); };
        framesTxt.onChange = function () { saveSetting("frames", framesTxt.text); };
        selOnlyChk.onClick = function () { saveSetting("selectedOnly", selOnlyChk.value); };

        applyBtn.onClick = function () {
            var n = parseInt(framesTxt.text, 10);
            if (isNaN(n)) { alert("Frames must be a number (e.g. 4). Use a negative number to start after the layer."); return; }
            saveSetting("frames", n);
            applyToSelected(presetTxt.text, n, selOnlyChk.value);
        };

        win.layout.layout(true);
        win.onResizing = win.onResize = function () { this.layout.resize(); };
        return win;
    }

    var ui = buildUI(thisObj);
    if (ui instanceof Window) { ui.center(); ui.show(); }
})(this);
