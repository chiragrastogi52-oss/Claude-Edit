/*
    InstaGrab — Instagram → After Effects
    A dockable ScriptUI panel: paste an Instagram link, it downloads the video
    at the highest quality available (via yt-dlp + ffmpeg), imports it into the
    project and drops it on the active comp's timeline at the playhead.

    Install: put this file in
      /Applications/Adobe After Effects <version>/Scripts/ScriptUI Panels/
    then restart AE and open it from the Window menu → InstaGrab.jsx

    Requires: Settings → Scripting & Expressions →
      "Allow Scripts to Write Files and Access Network" (turned on).
    macOS only.
*/

(function InstaGrabPanel(thisObj) {
    var VERSION = "1.0.0";
    var S = "InstaGrab"; // settings section
    var G = $.global.__InstaGrab = $.global.__InstaGrab || {};
    var IS_MAC = $.os.indexOf("Mac") !== -1;
    var PATH_PREFIX = 'export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:$PATH"; ';

    // ------------------------------------------------------------------ helper shell script
    // Written to ~/Library/Application Support/InstaGrab/instagrab.sh on every run,
    // so updating this .jsx updates the helper too.
    var HELPER = [
        '#!/bin/bash',
        '# InstaGrab helper v' + VERSION + ' — args: URL OUTDIR BROWSER JOBDIR',
        'URL="$1"; OUT="$2"; BROWSER="$3"; JOB="$4"',
        'export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:$PATH"',
        'LOG="$JOB/log.txt"; FILES="$JOB/files.txt"; RAW="$JOB/raw.txt"',
        ': > "$FILES"; : > "$RAW"',
        'finish() { echo "$1" > "$JOB/done.tmp"; mv "$JOB/done.tmp" "$JOB/done"; exit 0; }',
        'YTDLP="$(command -v yt-dlp)"',
        '[ -z "$YTDLP" ] && { echo "yt-dlp not found" >> "$LOG"; finish NO_YTDLP; }',
        'FF="$(command -v ffmpeg)"',
        '[ -z "$FF" ] && { echo "ffmpeg not found" >> "$LOG"; finish NO_FFMPEG; }',
        'mkdir -p "$OUT"',
        '# Best video + best audio. Sort: highest resolution first, then fps,',
        '# then prefer H.264/AAC at equal resolution (After Effects friendly).',
        'ARGS=(--newline --no-part --ignore-config --restrict-filenames',
        '  -f "bv*+ba/b" -S "res,fps,vcodec:h264,acodec:aac,br"',
        '  --merge-output-format mp4 --ffmpeg-location "$FF"',
        '  -o "$OUT/%(uploader_id|instagram)s_%(id)s.%(ext)s"',
        '  --print-to-file after_move:filepath "$RAW")',
        '[ "$BROWSER" != "none" ] && ARGS+=(--cookies-from-browser "$BROWSER")',
        'echo "STAGE:download" >> "$LOG"',
        '"$YTDLP" "${ARGS[@]}" "$URL" >> "$LOG" 2>&1',
        'RC=$?',
        '[ -s "$RAW" ] || finish "FAIL:$RC"',
        'while IFS= read -r f; do',
        '  [ -f "$f" ] || continue',
        '  case "${f##*.}" in',
        '    mp4|MP4|mov|MOV|m4v|webm|mkv)',
        '      VC=$("$FF" -hide_banner -i "$f" 2>&1 | grep -m1 "Video:" | sed -E "s/.*Video: ([A-Za-z0-9_]+).*/\\1/")',
        '      case "$VC" in',
        '        h264|hevc|prores|"") echo "$f" >> "$FILES" ;;',
        '        *)',
        '          echo "STAGE:convert $VC" >> "$LOG"',
        '          N="${f%.*}_h264.mp4"',
        '          if "$FF" -hide_banner -nostdin -y -i "$f" -c:v libx264 -crf 12 -preset slow -pix_fmt yuv420p -c:a aac -b:a 320k -movflags +faststart "$N" >> "$LOG" 2>&1; then',
        '            rm -f "$f"; echo "$N" >> "$FILES"',
        '          else echo "$f" >> "$FILES"; fi ;;',
        '      esac ;;',
        '    *) echo "$f" >> "$FILES" ;;',
        '  esac',
        'done < "$RAW"',
        'finish OK',
        ''
    ];

    // ------------------------------------------------------------------ utils
    function sq(s) { return "'" + String(s).replace(/'/g, "'\\''") + "'"; }
    function sh(cmd) { return system.callSystem("/bin/bash -c " + sq(PATH_PREFIX + cmd)); }
    function trim(s) { return String(s).replace(/^\s+|\s+$/g, ""); }
    function getSetting(k, d) { return app.settings.haveSetting(S, k) ? app.settings.getSetting(S, k) : d; }
    function setSetting(k, v) { app.settings.saveSetting(S, k, String(v)); }

    function readText(path) {
        var f = new File(path);
        if (!f.exists) return "";
        f.encoding = "UTF-8";
        if (!f.open("r")) return "";
        var t = f.read(); f.close();
        return t;
    }

    function writeHelper() {
        var dir = new Folder(Folder.userData.fsName + "/InstaGrab");
        if (!dir.exists) dir.create();
        var f = new File(dir.fsName + "/instagrab.sh");
        f.encoding = "UTF-8"; f.lineFeed = "Unix";
        f.open("w"); f.write(HELPER.join("\n")); f.close();
        sh("chmod +x " + sq(f.fsName));
        return f.fsName;
    }

    function canWriteFiles() {
        try {
            return app.preferences.getPrefAsLong("Main Pref Section", "Pref_SCRIPTING_FILE_NETWORK_SECURITY") == 1;
        } catch (e) { return true; }
    }

    function extractUrl(text) {
        var m = String(text).match(/https?:\/\/(www\.)?(instagram\.com|instagr\.am)\/[^\s'"<>]+/i);
        return m ? m[0] : null;
    }

    function shortPath(p, n) {
        p = String(p).replace(Folder("~").fsName, "~");
        return p.length > n ? "…" + p.substr(p.length - n + 1) : p;
    }

    // ------------------------------------------------------------------ UI
    var win = (thisObj instanceof Panel) ? thisObj
        : new Window("palette", "InstaGrab", undefined, { resizeable: true });
    win.orientation = "column";
    win.alignChildren = ["fill", "top"];
    win.spacing = 6; win.margins = 10;

    win.add("statictext", undefined, "Instagram link (post / reel / tv):");
    var urlField = win.add("edittext", undefined, "");
    urlField.preferredSize.width = 240;
    urlField.helpTip = "Paste an Instagram link here, or just click Paste & Grab.";

    var btnRow = win.add("group");
    btnRow.alignChildren = ["fill", "center"];
    var pasteBtn = btnRow.add("button", undefined, "Paste & Grab");
    var grabBtn = btnRow.add("button", undefined, "Grab");
    pasteBtn.helpTip = "Reads the link from your clipboard, downloads and adds it to the timeline.";
    grabBtn.helpTip = "Downloads the link typed in the box above.";

    var progress = win.add("progressbar", undefined, 0, 100);
    progress.preferredSize.height = 6;
    var status = win.add("statictext", undefined, "Ready.", { multiline: true, truncate: "end" });
    status.preferredSize.height = 32;

    var opt = win.add("panel", undefined, "Options");
    opt.alignChildren = ["fill", "top"]; opt.spacing = 4; opt.margins = [10, 14, 10, 8];
    var addChk = opt.add("checkbox", undefined, "Add to active comp at playhead");
    var newCompChk = opt.add("checkbox", undefined, "Make a new comp if none is open");
    var fitChk = opt.add("checkbox", undefined, "Scale layer to fit comp");

    var ckRow = opt.add("group");
    ckRow.add("statictext", undefined, "Log in via:");
    var BROWSERS = ["None", "Chrome", "Safari", "Firefox", "Brave", "Edge", "Opera", "Vivaldi", "Chromium"];
    var cookieDD = ckRow.add("dropdownlist", undefined, BROWSERS);
    cookieDD.helpTip = "For private or login-only posts: uses your Instagram login from this browser (stays on your Mac).";

    var projChk = opt.add("checkbox", undefined, "Save next to the .aep (if saved)");
    var folderRow = opt.add("group");
    folderRow.alignChildren = ["fill", "center"];
    var folderTxt = folderRow.add("statictext", undefined, "");
    folderTxt.preferredSize.width = 150;
    folderTxt.alignment = ["fill", "center"];
    var folderBtn = folderRow.add("button", undefined, "Folder…");
    folderBtn.alignment = ["right", "center"];

    var toolRow = win.add("group");
    toolRow.alignChildren = ["fill", "center"];
    var openBtn = toolRow.add("button", undefined, "Open Folder");
    var setupBtn = toolRow.add("button", undefined, "Install/Update yt-dlp");

    // restore settings
    addChk.value = getSetting("add", "1") === "1";
    newCompChk.value = getSetting("newComp", "1") === "1";
    fitChk.value = getSetting("fit", "0") === "1";
    projChk.value = getSetting("nextToProject", "1") === "1";
    cookieDD.selection = parseInt(getSetting("browser", "0"), 10) || 0;
    var baseFolder = getSetting("folder", Folder("~/Movies/InstaGrab").fsName);

    function outFolder() {
        if (projChk.value && app.project.file) {
            return app.project.file.parent.fsName + "/Instagram Downloads";
        }
        return baseFolder;
    }
    function refreshFolder() {
        folderTxt.text = shortPath(outFolder(), 30);
        folderTxt.helpTip = outFolder();
    }
    refreshFolder();

    addChk.onClick = function () { setSetting("add", addChk.value ? 1 : 0); newCompChk.enabled = fitChk.enabled = addChk.value; };
    newCompChk.onClick = function () { setSetting("newComp", newCompChk.value ? 1 : 0); };
    fitChk.onClick = function () { setSetting("fit", fitChk.value ? 1 : 0); };
    projChk.onClick = function () { setSetting("nextToProject", projChk.value ? 1 : 0); refreshFolder(); };
    cookieDD.onChange = function () { if (cookieDD.selection) setSetting("browser", cookieDD.selection.index); };
    addChk.onClick();
    setSetting("add", addChk.value ? 1 : 0);

    folderBtn.onClick = function () {
        var f = Folder(baseFolder).selectDlg("Where should InstaGrab save videos?");
        if (f) { baseFolder = f.fsName; setSetting("folder", baseFolder); projChk.value = false; setSetting("nextToProject", 0); refreshFolder(); }
    };
    openBtn.onClick = function () {
        var f = new Folder(outFolder());
        if (!f.exists) f.create();
        sh("open " + sq(f.fsName));
    };

    function setStatus(t) { status.text = t; try { win.layout.layout(true); } catch (e) {} }
    function setBusy(b) {
        pasteBtn.enabled = grabBtn.enabled = setupBtn.enabled = !b;
        if (!b) progress.value = 0;
    }

    win.onResizing = win.onResize = function () { this.layout.resize(); };

    // ------------------------------------------------------------------ yt-dlp setup
    function installYtDlp(silent) {
        if (!silent && !confirm(
            "InstaGrab uses yt-dlp (free, open-source downloader) to fetch Instagram videos.\n\n" +
            "This will install / update it into ~/.local/bin (via uv if available, otherwise from github.com/yt-dlp).\n\nContinue?")) return false;
        setStatus("Installing / updating yt-dlp…");
        setBusy(true);
        var out = sh(
            'mkdir -p "$HOME/.local/bin"; ' +
            'if command -v uv >/dev/null 2>&1; then uv tool install --upgrade yt-dlp 2>&1; ' +
            'else curl -fsSL https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_macos -o "$HOME/.local/bin/yt-dlp" 2>&1 && chmod +x "$HOME/.local/bin/yt-dlp"; fi; ' +
            'echo "VERSION:$(yt-dlp --version 2>/dev/null)"');
        setBusy(false);
        var m = out.match(/VERSION:(\S+)/);
        if (m) { setStatus("yt-dlp " + m[1] + " ready."); return true; }
        setStatus("Couldn't install yt-dlp. See alert.");
        alert("yt-dlp install failed:\n\n" + out.substr(-800));
        return false;
    }
    setupBtn.onClick = function () { installYtDlp(false); };

    // ------------------------------------------------------------------ download job
    function startJob(rawText) {
        if (G.busy) return;
        if (!IS_MAC) { alert("InstaGrab currently supports macOS only."); return; }
        if (!canWriteFiles()) {
            alert("Turn on: After Effects → Settings → Scripting & Expressions →\n\"Allow Scripts to Write Files and Access Network\"\n\nthen try again.");
            return;
        }
        var url = extractUrl(rawText);
        if (!url) { setStatus("That doesn't look like an Instagram link."); return; }
        urlField.text = url;

        var out = new Folder(outFolder());
        if (!out.exists) out.create();
        var job = new Folder(Folder.temp.fsName + "/instagrab_" + new Date().getTime());
        job.create();
        var helper = writeHelper();
        var browser = (cookieDD.selection && cookieDD.selection.index > 0) ? cookieDD.selection.text.toLowerCase() : "none";

        system.callSystem("/bin/bash -c " + sq(
            "nohup /bin/bash " + sq(helper) + " " + sq(url) + " " + sq(out.fsName) + " " +
            sq(browser) + " " + sq(job.fsName) + " >/dev/null 2>&1 &"));

        G.job = job.fsName;
        G.url = url;
        G.started = new Date().getTime();
        G.busy = true;
        setBusy(true);
        setStatus("Starting download…");
        G.taskId = app.scheduleTask("$.global.__InstaGrab.poll()", 400, true);
    }

    function stopPolling() {
        try { app.cancelTask(G.taskId); } catch (e) {}
        G.busy = false;
        setBusy(false);
    }

    function describeProgress(log) {
        var stage = "Contacting Instagram…", pct = -1, m, re = /\[download\]\s+([\d.]+)%/g, n = 0;
        while ((m = re.exec(log)) !== null) { pct = parseFloat(m[1]); }
        var dests = log.match(/\[download\] Destination:/g);
        n = dests ? dests.length : 0;
        if (pct >= 0) stage = "Downloading" + (n > 1 ? " stream " + n : "") + "… " + Math.round(pct) + "%";
        if (/\[Merger\]/.test(log)) { stage = "Merging video + audio…"; pct = 100; }
        var c = log.match(/STAGE:convert (\S+)/);
        if (c) { stage = "Converting " + c[1] + " → H.264 for AE…"; pct = 100; }
        return { text: stage, pct: pct };
    }

    G.poll = function () {
        try {
            var log = readText(G.job + "/log.txt");
            var done = new File(G.job + "/done");
            if (!done.exists) {
                var p = describeProgress(log);
                setStatus(p.text);
                if (p.pct >= 0) progress.value = p.pct;
                if (new Date().getTime() - G.started > 15 * 60 * 1000) {
                    stopPolling();
                    setStatus("Timed out after 15 minutes.");
                }
                return;
            }
            stopPolling();
            var code = trim(readText(done.fsName));
            if (code === "OK") {
                var files = [], lines = readText(G.job + "/files.txt").split(/\r?\n/);
                for (var i = 0; i < lines.length; i++) if (trim(lines[i])) files.push(trim(lines[i]));
                importFiles(files);
            } else {
                handleError(code, log);
            }
        } catch (e) {
            stopPolling();
            setStatus("Error: " + e.toString());
        }
    };

    function handleError(code, log) {
        if (code === "NO_YTDLP") {
            setStatus("yt-dlp isn't installed.");
            if (installYtDlp(false)) startJob(G.url);
            return;
        }
        if (code === "NO_FFMPEG") {
            setStatus("ffmpeg not found.");
            alert("InstaGrab needs ffmpeg (to merge the max-quality video and audio streams).\n\nInstall it, e.g. with Homebrew:\n  brew install ffmpeg");
            return;
        }
        var errs = log.match(/ERROR:[^\n]*/g);
        var last = errs ? errs[errs.length - 1] : trim(log).split("\n").pop();
        var hint = "";
        if (/login|log in|rate.?limit|not available|private|cookies|empty media/i.test(log)) {
            hint = "\n\nTip: Instagram wants a login for this one. Pick your browser under \"Log in via\" (one where you're logged into Instagram) and try again.";
        } else if (/Unsupported URL|Unable to extract|HTTP Error 4/i.test(log)) {
            hint = "\n\nTip: Instagram may have changed something — click \"Install/Update yt-dlp\" and try again.";
        }
        setStatus("Download failed. See alert.");
        alert("InstaGrab couldn't download that link.\n\n" + String(last).substr(0, 500) + hint);
    }

    // ------------------------------------------------------------------ import + timeline
    function getBin(name) {
        for (var i = 1; i <= app.project.numItems; i++) {
            var it = app.project.item(i);
            if (it instanceof FolderItem && it.name === name && it.parentFolder === app.project.rootFolder) return it;
        }
        return app.project.items.addFolder(name);
    }

    function fitLayer(layer, comp, item) {
        if (!item.width || !item.height) return;
        var s = Math.min(comp.width / item.width, comp.height / item.height) * 100;
        layer.property("ADBE Transform Group").property("ADBE Scale").setValue([s, s]);
    }

    function importFiles(paths) {
        if (!paths.length) { setStatus("Nothing was downloaded."); return; }
        app.beginUndoGroup("InstaGrab: Import Instagram video");
        var comp = (app.project.activeItem instanceof CompItem) ? app.project.activeItem : null;
        var bin = getBin("Instagram");
        var items = [], failed = [];
        for (var i = 0; i < paths.length; i++) {
            var f = new File(paths[i]);
            if (!f.exists) { failed.push(paths[i]); continue; }
            try {
                var item = app.project.importFile(new ImportOptions(f));
                item.parentFolder = bin;
                items.push(item);
            } catch (e) { failed.push(f.name + " (" + e.toString() + ")"); }
        }

        var placed = 0;
        if (addChk.value && items.length) {
            if (!comp && newCompChk.value) {
                var first = items[0];
                var dur = 0;
                for (var d = 0; d < items.length; d++) dur += items[d].duration > 0 ? items[d].duration : 5;
                comp = app.project.items.addComp(
                    first.name.replace(/\.[^.]+$/, ""),
                    first.width || 1080, first.height || 1920, first.pixelAspect || 1,
                    Math.max(dur, 1), first.frameRate > 0 ? first.frameRate : 30);
                comp.parentFolder = bin;
                comp.openInViewer();
            }
            if (comp) {
                var t = comp.time;
                for (var j = 0; j < items.length; j++) {
                    var L = comp.layers.add(items[j]);
                    L.startTime = t;
                    if (items[j].duration <= 0) L.outPoint = t + 5;
                    if (fitChk.value) fitLayer(L, comp, items[j]);
                    t += items[j].duration > 0 ? items[j].duration : 5;
                    placed++;
                }
            }
        }
        app.endUndoGroup();

        var it0 = items[0];
        var info = it0 ? (it0.width + "×" + it0.height + (it0.frameRate ? " @ " + Math.round(it0.frameRate * 100) / 100 + "fps" : "")) : "";
        var msg = "✓ " + items.length + " file" + (items.length === 1 ? "" : "s") + " imported" +
            (info ? " (" + info + ")" : "") +
            (placed ? ", added to \"" + comp.name + "\"." : (addChk.value ? " — open a comp to add it." : "."));
        setStatus(msg);
        progress.value = 100;
        urlField.text = "";
        if (failed.length) alert("Some files couldn't be imported:\n\n" + failed.join("\n"));
    }

    // ------------------------------------------------------------------ wire buttons
    pasteBtn.onClick = function () {
        var clip = system.callSystem("/usr/bin/pbpaste");
        if (!extractUrl(clip)) { setStatus("No Instagram link on the clipboard. Copy one first."); return; }
        startJob(clip);
    };
    grabBtn.onClick = function () { startJob(urlField.text); };

    // Project file may change between uses
    win.onActivate = function () { refreshFolder(); };

    if (win instanceof Window) { win.center(); win.show(); }
    else { win.layout.layout(true); win.layout.resize(); }
})(this);
