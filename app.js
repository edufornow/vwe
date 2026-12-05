// Default Apps Script Web App URL (can also be set in the Sheet URL modal)
const DEFAULT_SHEETS_URL = "https://script.google.com/macros/s/AKfycbx6GQvE8fnN9Ck4SS2LZki-fGHsVFfUH52W_Q8j1kZHw8k4frv5iMSp69nIwI_KrjYk4A/exec";
const QR_UNLOCK_STORAGE_KEY = "vwe_qr_scan_unlocked_v1";
const GENUINE_SHEET_MSG = "Buy genuine board answer sheet";

let sheetsEndpointUrl = localStorage.getItem("vwe_sheets_endpoint") || DEFAULT_SHEETS_URL;
let runtimeGeminiKey = "";
let activeSession = JSON.parse(localStorage.getItem("vwe_session_user") || "null");
let attachedSheets = [];
let qrStream = null;
let qrScanRafId = null;
let authMode = "login";
let isQrScanUnlocked = localStorage.getItem(QR_UNLOCK_STORAGE_KEY) === "true";

// Exact 25x25 QR matrix from paper.html
const VWE_QR_MATRIX = [
  "1111111011001111001111111",
  "1000001000010001001000001",
  "1011101010011100001011101",
  "1011101001111001001011101",
  "1011101001010001101011101",
  "1000001010000110001000001",
  "1111111010101010101111111",
  "0000000001001100000000000",
  "1010011001000101100101011",
  "0110101000010000000011011",
  "1110011110101111000001111",
  "0101010101110100010000110",
  "0001011010111100000001001",
  "0011000100011111100001011",
  "1101011100000001100011111",
  "0100000000100001111100010",
  "0010001111101111111111101",
  "0000000010011111000010011",
  "1111111011111001011110111",
  "1000001000001111000010000",
  "1011101011101111111111011",
  "1011101011100110000010110",
  "1011101010011001000001000",
  "1000001000011001010100111",
  "1111111011101101101011011"
];

// Precompute 7x7 finder pattern coordinates (top-left, top-right, bottom-left of 25x25 grid)
const FINDER_CELLS = (() => {
  const cells = [];
  const origins = [
    [0, 0],
    [18, 0],
    [0, 18]
  ];
  for (const [ox, oy] of origins) {
    for (let dy = 0; dy < 7; dy++) {
      for (let dx = 0; dx < 7; dx++) {
        cells.push({ x: ox + dx, y: oy + dy, bit: VWE_QR_MATRIX[oy + dy][ox + dx] });
      }
    }
  }
  return cells;
})();

window.addEventListener("DOMContentLoaded", () => {
  const paperSel = document.getElementById("paperNumberSelect");
  if (paperSel) {
    for (let i = 1; i <= 19; i++) {
      const opt = document.createElement("option");
      opt.value = `Sample Paper ${i}`;
      opt.textContent = `Paper ${String(i).padStart(2, "0")}`;
      paperSel.appendChild(opt);
    }
  }

  const sheetsInput = document.getElementById("sheetsWebAppUrlInput");
  if (sheetsInput) sheetsInput.value = sheetsEndpointUrl;

  syncQrUnlockUi();
  renderPaperModalAssets();
  runBootLoading();
});

// ==================== QR UNLOCK STATE ====================
function unlockScanAccess() {
  isQrScanUnlocked = true;
  localStorage.setItem(QR_UNLOCK_STORAGE_KEY, "true");
  syncQrUnlockUi();
}

function syncQrUnlockUi() {
  const hint = document.getElementById("qrScanHint");
  if (hint) {
    if (isQrScanUnlocked) {
      hint.textContent = "QR verified — scan access unlocked";
      hint.className = "text-[11px] font-bold text-emerald-400";
    } else {
      hint.textContent = "Point QR into frame to unlock scanning";
      hint.className = "text-[11px] text-gray-300";
    }
  }
}

// ==================== CUSTOM POPUPS (NO alert()) ====================
function showCustomPopup(title, message, isError = false) {
  document.getElementById("popupTitle").textContent = title;
  document.getElementById("popupBody").textContent = message;
  const iconBox = document.getElementById("popupIconBox");
  iconBox.innerHTML = isError
    ? '<i class="fa-solid fa-triangle-exclamation text-rose-400"></i>'
    : '<i class="fa-solid fa-circle-check text-vwe-400"></i>';
  document.getElementById("customPopupModal").classList.remove("hidden");
}

function closeCustomPopup() {
  document.getElementById("customPopupModal").classList.add("hidden");
}

function toggleModal(id, show) {
  document.getElementById(id).classList.toggle("hidden", !show);
}

function saveSheetsUrl() {
  sheetsEndpointUrl = document.getElementById("sheetsWebAppUrlInput").value.trim();
  localStorage.setItem("vwe_sheets_endpoint", sheetsEndpointUrl);
  toggleModal("sheetsConfigModal", false);
  showCustomPopup("Saved", "Google Sheets backend URL saved.");
}

// ==================== LOADING & REQUIRED SIGN-IN GATE ====================
function runBootLoading() {
  const bar = document.getElementById("loadingProgressBar");
  const msg = document.getElementById("loadingMessage");
  const overlay = document.getElementById("loadingOverlay");

  setTimeout(() => { bar.style.width = "60%"; msg.textContent = "Checking Google Sheets session..."; }, 200);
  setTimeout(() => { bar.style.width = "100%"; msg.textContent = "Ready"; }, 500);
  setTimeout(() => {
    overlay.classList.add("opacity-0");
    setTimeout(() => {
      overlay.classList.add("hidden");
      if (activeSession && activeSession.email && activeSession.productKey) {
        updateProfileBanner();
        document.getElementById("authGateScreen").classList.add("hidden");
      } else {
        activeSession = null;
        localStorage.removeItem("vwe_session_user");
        document.getElementById("authGateScreen").classList.remove("hidden");
      }
    }, 350);
  }, 750);
}

function switchAuthTab(mode) {
  authMode = mode;
  const loginBtn = document.getElementById("tabLoginBtn");
  const regBtn = document.getElementById("tabRegisterBtn");
  const keyField = document.getElementById("registerKeyField");
  const submitBtn = document.getElementById("authSubmitBtn");

  if (mode === "login") {
    loginBtn.className = "py-2 rounded-lg bg-vwe-600 text-white transition";
    regBtn.className = "py-2 rounded-lg text-gray-400 hover:text-white transition";
    keyField.classList.add("hidden");
    submitBtn.textContent = "Sign In";
  } else {
    regBtn.className = "py-2 rounded-lg bg-vwe-600 text-white transition";
    loginBtn.className = "py-2 rounded-lg text-gray-400 hover:text-white transition";
    keyField.classList.remove("hidden");
    submitBtn.textContent = "Register w/ Key";
  }
}

async function hashPass(password) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(password));
  return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, "0")).join("");
}

async function postToSheet(payload) {
  if (!sheetsEndpointUrl) {
    throw new Error("Google Sheets Apps Script URL is not set. Open 'Sheet URL' first.");
  }
  const res = await fetch(sheetsEndpointUrl, {
    method: "POST",
    body: JSON.stringify(payload)
  });
  return await res.json();
}

async function submitAuthForm(e) {
  e.preventDefault();
  const email = document.getElementById("authEmailInput").value.trim();
  const pw = document.getElementById("authPasswordInput").value;
  const keyCode = document.getElementById("authKeyInput").value.trim();

  if (!email || !pw) {
    return showCustomPopup("Missing Fields", "Enter both your email and password.", true);
  }
  if (authMode === "register" && !keyCode) {
    return showCustomPopup("Key Required", "A referral or monthly product key is required to register.", true);
  }

  try {
    const passwordHash = await hashPass(pw);
    const data = await postToSheet({
      action: authMode === "register" ? "register" : "login",
      email,
      passwordHash,
      keyCode
    });

    if (!data.ok) {
      return showCustomPopup("Access Denied", data.message || "Authentication failed.", true);
    }

    activeSession = data.user;
    runtimeGeminiKey = data.geminiApiKey || "";
    localStorage.setItem("vwe_session_user", JSON.stringify(activeSession));
    updateProfileBanner();
    document.getElementById("authGateScreen").classList.add("hidden");
  } catch (err) {
    showCustomPopup("Backend Error", err.message, true);
  }
}

function signOutAccount() {
  activeSession = null;
  runtimeGeminiKey = "";
  localStorage.removeItem("vwe_session_user");
  updateProfileBanner();
  switchAuthTab("login");
  document.getElementById("authGateScreen").classList.remove("hidden");
}

function updateProfileBanner() {
  if (!activeSession) {
    document.getElementById("profileEmailText").textContent = "Not Signed In";
    document.getElementById("profilePlanBadge").textContent = "LOCKED";
    document.getElementById("profileKeyMeta").textContent = "Sign in with a valid key to access evaluator";
    document.getElementById("statTotalEvaluations").textContent = "0";
    document.getElementById("statAverageScore").textContent = "0%";
    return;
  }
  document.getElementById("profileEmailText").textContent = activeSession.email;
  document.getElementById("profilePlanBadge").textContent = activeSession.plan || "ACTIVE";
  document.getElementById("profileKeyMeta").textContent = `Key: ${activeSession.productKey} • Expiry: ${activeSession.expiryDate || "PERMANENT"}`;
  document.getElementById("statTotalEvaluations").textContent = activeSession.totalEvaluations || 0;
  document.getElementById("statAverageScore").textContent = `${activeSession.avgScore || 0}%`;
}

// ==================== KEYS, REFERRALS & DUMMY PAYMENT ====================
function openDummyPayModal() {
  toggleModal("subscriptionModal", false);
  toggleModal("dummyPayModal", true);
}

async function redeemKeyForCurrentUser() {
  if (!activeSession) {
    toggleModal("subscriptionModal", false);
    return showCustomPopup("Sign In Required", "Sign in first to apply a key.", true);
  }
  const keyCode = document.getElementById("redeemKeyField").value.trim();
  if (!keyCode) return showCustomPopup("Empty Key", "Enter a referral or monthly key.", true);

  try {
    const res = await postToSheet({ action: "redeemKey", email: activeSession.email, keyCode });
    if (!res.ok) return showCustomPopup("Key Error", res.message, true);

    activeSession.plan = res.plan;
    activeSession.productKey = res.productKey;
    activeSession.expiryDate = res.expiryDate;
    localStorage.setItem("vwe_session_user", JSON.stringify(activeSession));
    updateProfileBanner();
    toggleModal("subscriptionModal", false);
    showCustomPopup("Key Activated", `${res.plan} access active (${res.expiryDate}).`);
  } catch (err) {
    showCustomPopup("Error", err.message, true);
  }
}

async function addReferralKeyToSheet() {
  const masterKey = document.getElementById("adminMasterKeyInput").value.trim();
  const newKey = document.getElementById("newReferralCodeInput").value.trim();
  const keyType = document.getElementById("newReferralTypeSelect").value;
  try {
    const res = await postToSheet({ action: "createKey", masterKey, newKey, keyType });
    showCustomPopup(res.ok ? "Key Added" : "Failed", res.message, !res.ok);
  } catch (err) {
    showCustomPopup("Error", err.message, true);
  }
}

// ==================== PAPER.HTML SHEET MODAL ====================
function openPaperSheetModal() {
  toggleModal("paperSheetModal", true);
}

function renderPaperModalAssets() {
  const qrBox = document.getElementById("modalQrBox");
  const svgNS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttribute("viewBox", "0 0 25 25");
  svg.style.width = "100%";
  svg.style.height = "100%";
  svg.style.shapeRendering = "crispEdges";

  VWE_QR_MATRIX.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (row[x] === "1") {
        const r = document.createElementNS(svgNS, "rect");
        r.setAttribute("x", x);
        r.setAttribute("y", y);
        r.setAttribute("width", 1);
        r.setAttribute("height", 1);
        r.setAttribute("fill", "#000000");
        svg.appendChild(r);
      }
    }
  });
  qrBox.innerHTML = "";
  qrBox.appendChild(svg);

  const linesEl = document.getElementById("modalRuledLines");
  linesEl.innerHTML = "";
  for (let i = 0; i < 21; i++) {
    const line = document.createElement("div");
    line.style.height = "8mm";
    line.style.borderBottom = "0.8pt solid #1a1a1a";
    line.style.width = "100%";
    linesEl.appendChild(line);
  }
}

// ==================== BOOKLET PDF PAGES PREVIEW ====================
function resetBookletStrip() {
  document.getElementById("bookletPagesStrip").classList.add("hidden");
  document.getElementById("bookletThumbsContainer").innerHTML = "";
}

async function previewSelectedBooklet() {
  const pdfPath = document.getElementById("bookletPathSelect").value;
  try {
    const pdf = await pdfjsLib.getDocument(encodeURI(pdfPath)).promise;
    const strip = document.getElementById("bookletPagesStrip");
    const container = document.getElementById("bookletThumbsContainer");
    document.getElementById("bookletPagesTotal").textContent = pdf.numPages;
    strip.classList.remove("hidden");
    container.innerHTML = "";

    const limit = Math.min(pdf.numPages, 15);
    for (let p = 1; p <= limit; p++) {
      const page = await pdf.getPage(p);
      const vp = page.getViewport({ scale: 0.35 });
      const canvas = document.createElement("canvas");
      canvas.width = vp.width;
      canvas.height = vp.height;
      await page.render({ canvasContext: canvas.getContext("2d"), viewport: vp }).promise;

      const btn = document.createElement("button");
      btn.className = "shrink-0 w-14 h-16 rounded border border-vwe-500/30 overflow-hidden bg-slate-900 relative";
      btn.innerHTML = `<img src="${canvas.toDataURL("image/jpeg", 0.75)}" class="w-full h-full object-cover"><span class="text-[9px] bg-black/80 text-white absolute bottom-0 inset-x-0">P${p}</span>`;
      btn.onclick = () => {
        const compressed = compressCanvasToJpeg(canvas);
        attachedSheets.push({
          name: `Booklet_P${p}.jpg`,
          base64: compressed.split(",")[1],
          mimeType: "image/jpeg",
          preview: compressed
        });
        renderAttachedSheets();
      };
      container.appendChild(btn);
    }
  } catch (err) {
    showCustomPopup("Booklet Load Error", `Could not open ${pdfPath}. Verify VWE-MATERIAL/ exists in your repository.`, true);
  }
}

// ==================== MULTI-SCALE QR SCANNER (UNLOCKS ON FIRST RECOGNITION) ====================
function detectVweQrInCanvas(srcCanvas) {
  const w = srcCanvas.width;
  const h = srcCanvas.height;
  if (!w || !h) return { found: false, score: 0 };

  // Normalize into a fast working canvas keeping aspect ratio
  const maxSide = 480;
  const scale = Math.min(1, maxSide / Math.max(w, h));
  const work = document.createElement("canvas");
  work.width = Math.max(64, Math.round(w * scale));
  work.height = Math.max(64, Math.round(h * scale));
  const ctx = work.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(srcCanvas, 0, 0, work.width, work.height);

  const img = ctx.getImageData(0, 0, work.width, work.height).data;
  const cw = work.width;
  const ch = work.height;

  // Build fast grayscale luminance array
  const lum = new Float32Array(cw * ch);
  let sum = 0;
  for (let i = 0, p = 0; i < img.length; i += 4, p++) {
    const v = 0.299 * img[i] + 0.587 * img[i + 1] + 0.114 * img[i + 2];
    lum[p] = v;
    sum += v;
  }
  const avgLum = sum / Math.max(1, lum.length);
  const threshold = Math.min(215, Math.max(85, avgLum * 0.82));

  const bitAt = (x, y) => {
    const px = Math.max(0, Math.min(cw - 1, Math.round(x)));
    const py = Math.max(0, Math.min(ch - 1, Math.round(y)));
    return lum[py * cw + px] < threshold ? "1" : "0";
  };

  let bestScore = 0;
  const minDim = Math.min(cw, ch);
  const sizes = [minDim * 0.14, minDim * 0.22, minDim * 0.34, minDim * 0.50];

  for (const boxSize of sizes) {
    const stepX = Math.max(8, boxSize * 0.22);
    const stepY = Math.max(8, boxSize * 0.22);

    for (let y0 = 0; y0 <= ch - boxSize * 0.7; y0 += stepY) {
      for (let x0 = 0; x0 <= cw - boxSize * 0.7; x0 += stepX) {
        const cellW = boxSize / 25;
        const cellH = boxSize / 25;

        let darkCount = 0;
        let matrixMatch = 0;

        for (let gy = 0; gy < 25; gy++) {
          const cy = y0 + (gy + 0.5) * cellH;
          for (let gx = 0; gx < 25; gx++) {
            const cx = x0 + (gx + 0.5) * cellW;
            const b = bitAt(cx, cy);
            if (b === "1") darkCount++;
            if (b === VWE_QR_MATRIX[gy][gx]) matrixMatch++;
          }
        }

        const density = darkCount / 625;
        if (density < 0.22 || density > 0.78) continue;

        let finderMatch = 0;
        for (const fc of FINDER_CELLS) {
          const cx = x0 + (fc.x + 0.5) * cellW;
          const cy = y0 + (fc.y + 0.5) * cellH;
          if (bitAt(cx, cy) === fc.bit) finderMatch++;
        }

        const matrixAcc = matrixMatch / 625;
        const finderAcc = finderMatch / FINDER_CELLS.length;
        const score = matrixAcc * 0.55 + finderAcc * 0.45;
        if (score > bestScore) bestScore = score;
      }
    }
  }

  return { found: bestScore >= 0.54, score: bestScore };
}

function scanSourceForQr(sourceEl) {
  const w = sourceEl.width || sourceEl.videoWidth;
  const h = sourceEl.height || sourceEl.videoHeight;
  if (!w || !h) return false;

  const base = document.createElement("canvas");
  base.width = w;
  base.height = h;
  base.getContext("2d").drawImage(sourceEl, 0, 0, w, h);

  // Check current orientation first
  if (detectVweQrInCanvas(base).found) {
    unlockScanAccess();
    return true;
  }

  // Check 90°, 180°, 270° rotations so sideways/upside-down captures still read the QR
  let curr = base;
  for (let i = 0; i < 3; i++) {
    const next = document.createElement("canvas");
    next.width = curr.height;
    next.height = curr.width;
    const nctx = next.getContext("2d");
    nctx.translate(next.width / 2, next.height / 2);
    nctx.rotate(Math.PI / 2);
    nctx.drawImage(curr, -curr.width / 2, -curr.height / 2);
    curr = next;

    if (detectVweQrInCanvas(curr).found) {
      unlockScanAccess();
      return true;
    }
  }

  return false;
}

// ==================== QR-GATED CAMERA SCANNER ====================
function stopQrAutoLoop() {
  if (qrScanRafId) {
    cancelAnimationFrame(qrScanRafId);
    qrScanRafId = null;
  }
}

function startQrAutoLoop() {
  stopQrAutoLoop();
  let lastCheck = 0;
  const tick = (now) => {
    const video = document.getElementById("qrVideoEl");
    if (!video || !qrStream) return;
    if (now - lastCheck >= 350 && video.readyState >= 2) {
      lastCheck = now;
      if (scanSourceForQr(video)) {
        syncQrUnlockUi();
      }
    }
    qrScanRafId = requestAnimationFrame(tick);
  };
  qrScanRafId = requestAnimationFrame(tick);
}

async function openQrCamera() {
  syncQrUnlockUi();
  toggleModal("qrCameraModal", true);
  try {
    qrStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } }
    });
    const video = document.getElementById("qrVideoEl");
    video.srcObject = qrStream;
    video.onloadedmetadata = () => startQrAutoLoop();
  } catch (err) {
    closeQrCamera();
    showCustomPopup("Camera Error", "Unable to access camera: " + err.message, true);
  }
}

function closeQrCamera() {
  stopQrAutoLoop();
  if (qrStream) {
    qrStream.getTracks().forEach(t => t.stop());
    qrStream = null;
  }
  toggleModal("qrCameraModal", false);
}

function attemptQrGatedCapture() {
  const video = document.getElementById("qrVideoEl");
  if (!video || !video.videoWidth || !video.videoHeight) {
    return showCustomPopup("Camera Loading", "Wait a moment for the camera feed to start.", true);
  }

  // Try scanning right now; unlocks immediately if recognized
  scanSourceForQr(video);

  if (!isQrScanUnlocked) {
    closeQrCamera();
    return showCustomPopup(GENUINE_SHEET_MSG, GENUINE_SHEET_MSG, true);
  }

  const snapCanvas = document.createElement("canvas");
  snapCanvas.width = video.videoWidth;
  snapCanvas.height = video.videoHeight;
  snapCanvas.getContext("2d").drawImage(video, 0, 0);

  const dataUrl = compressCanvasToJpeg(snapCanvas);
  attachedSheets.push({
    name: `QR_Verified_Sheet_${attachedSheets.length + 1}.jpg`,
    base64: dataUrl.split(",")[1],
    mimeType: "image/jpeg",
    preview: dataUrl,
    qrVerified: true
  });
  renderAttachedSheets();
  closeQrCamera();
}

// ==================== FILE UPLOAD & FAST COMPRESSION ====================
function compressCanvasToJpeg(src) {
  const maxDim = 1200;
  let w = src.width || src.videoWidth;
  let h = src.height || src.videoHeight;
  if (w > maxDim || h > maxDim) {
    if (w > h) { h = Math.round((h * maxDim) / w); w = maxDim; }
    else { w = Math.round((w * maxDim) / h); h = maxDim; }
  }
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  c.getContext("2d").drawImage(src, 0, 0, w, h);
  return c.toDataURL("image/jpeg", 0.78);
}

function handleSheetFiles(e) {
  processSheetFiles(Array.from(e.target.files));
}

async function processSheetFiles(files) {
  for (const file of files) {
    if (file.type === "application/pdf") {
      const buf = await file.arrayBuffer();
      const pdf = await pdfjsLib.getDocument({ data: buf }).promise;
      for (let p = 1; p <= pdf.numPages; p++) {
        const page = await pdf.getPage(p);
        const vp = page.getViewport({ scale: 1.35 });
        const c = document.createElement("canvas");
        c.width = vp.width;
        c.height = vp.height;
        await page.render({ canvasContext: c.getContext("2d"), viewport: vp }).promise;

        scanSourceForQr(c);
        if (!isQrScanUnlocked) {
          showCustomPopup(GENUINE_SHEET_MSG, GENUINE_SHEET_MSG, true);
          continue;
        }

        const url = compressCanvasToJpeg(c);
        attachedSheets.push({ name: `${file.name} P${p}`, base64: url.split(",")[1], mimeType: "image/jpeg", preview: url });
      }
      renderAttachedSheets();
    } else if (file.type.startsWith("image/")) {
      const img = new Image();
      img.onload = () => {
        scanSourceForQr(img);
        if (!isQrScanUnlocked) {
          return showCustomPopup(GENUINE_SHEET_MSG, GENUINE_SHEET_MSG, true);
        }

        const url = compressCanvasToJpeg(img);
        attachedSheets.push({ name: file.name, base64: url.split(",")[1], mimeType: "image/jpeg", preview: url });
        renderAttachedSheets();
      };
      img.src = URL.createObjectURL(file);
    }
  }
}

function renderAttachedSheets() {
  const grid = document.getElementById("attachedGrid");
  const box = document.getElementById("attachedSheetsBox");
  document.getElementById("attachedCount").textContent = attachedSheets.length;
  grid.innerHTML = "";
  box.classList.toggle("hidden", attachedSheets.length === 0);

  attachedSheets.forEach((item, idx) => {
    const div = document.createElement("div");
    div.className = "relative rounded-lg overflow-hidden border border-vwe-500/30 h-20 bg-slate-900";
    div.innerHTML = `
      <img src="${item.preview}" class="w-full h-full object-cover">
      <button onclick="attachedSheets.splice(${idx},1);renderAttachedSheets()" class="absolute top-1 right-1 bg-black/80 text-white w-5 h-5 rounded-full text-[10px]">✕</button>
    `;
    grid.appendChild(div);
  });
}

function clearAttachedSheets() {
  attachedSheets = [];
  document.getElementById("sheetFileInput").value = "";
  renderAttachedSheets();
}

// ==================== EVALUATION (REJECTS IF TOP-RIGHT VWE SIGN MISSING) ====================
async function startEvaluation() {
  if (!activeSession || !activeSession.productKey) {
    return showCustomPopup("Sign In Required", "Sign in with a valid key before evaluating.", true);
  }
  if (!runtimeGeminiKey) {
    return showCustomPopup("API Key Missing", "Ensure GEMINI_API_KEY is set in your Google Apps Script backend and sign in again.", true);
  }
  if (attachedSheets.length === 0) {
    return showCustomPopup("No Sheet Attached", "Scan or upload an answer sheet first.", true);
  }

  const bookletSelect = document.getElementById("bookletPathSelect");
  const subject = bookletSelect.options[bookletSelect.selectedIndex].dataset.subject;
  const paper = document.getElementById("paperNumberSelect").value;
  const model = document.getElementById("geminiModelSelect").value;
  const mode = document.getElementById("markingModeSelect").value;
  const maxMarks = document.getElementById("customMaxMarks").value.trim();
  const notes = document.getElementById("questionNotesInput").value.trim();

  document.getElementById("reportEmptyState").classList.add("hidden");
  document.getElementById("reportResultState").classList.add("hidden");
  document.getElementById("reportLoadingState").classList.remove("hidden");

  const t0 = performance.now();
  const timer = setInterval(() => {
    document.getElementById("evalElapsedText").textContent = `${((performance.now() - t0) / 1000).toFixed(1)}s`;
  }, 100);

  const systemPrompt = `You are VWE Evaluator™, a CBSE Class 10 Board Examiner.
STEP 1 — MANDATORY TOP-RIGHT VWE SIGN VERIFICATION:
Inspect the TOP-RIGHT header region of the uploaded answer sheet image(s).
The sheet MUST display the "VWE" mark/sign in the top-right header area (as seen in the VWE board sheet).
If the top-right "VWE" sign is NOT present or clearly missing, set "topRightVweDetected": false and do NOT award marks.

STEP 2 — EVALUATION:
If "topRightVweDetected" is true, evaluate against CBSE step-marking rules for ${subject} (${paper}) in ${mode.toUpperCase()} mode.
Return ONLY valid JSON:
{
  "topRightVweDetected": Boolean,
  "rejectionReason": "String",
  "transcription": "String",
  "marksAwarded": Number,
  "maxMarks": Number,
  "percentage": Number,
  "grade": "String",
  "stepsBreakdown": [{ "stepNumber": Number, "description": "String", "marksAllocated": Number, "marksGiven": Number, "status": "correct"|"partial"|"incorrect", "comment": "String" }],
  "strengths": ["String"],
  "deductionsAndMissingPoints": ["String"],
  "officialCbseModelAnswer": "String"
}`;

  let promptText = `Booklet: ${bookletSelect.value}\nSubject: ${subject}\nPaper: ${paper}\nMode: ${mode}\n`;
  if (maxMarks) promptText += `Max Marks: ${maxMarks}\n`;
  if (notes) promptText += `Notes: ${notes}\n`;

  const parts = [{ text: promptText }];
  attachedSheets.forEach(s => parts.push({ inlineData: { mimeType: s.mimeType, data: s.base64 } }));

  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${runtimeGeminiKey}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts }],
        systemInstruction: { parts: [{ text: systemPrompt }] },
        generationConfig: { responseMimeType: "application/json", temperature: 0.1 }
      })
    });

    const raw = await res.json();
    clearInterval(timer);
    if (raw.error) throw new Error(raw.error.message);

    const parsed = JSON.parse(raw.candidates[0].content.parts[0].text);

    if (!parsed.topRightVweDetected) {
      document.getElementById("reportLoadingState").classList.add("hidden");
      document.getElementById("reportEmptyState").classList.remove("hidden");
      return showCustomPopup(
        GENUINE_SHEET_MSG,
        parsed.rejectionReason || GENUINE_SHEET_MSG,
        true
      );
    }

    const elapsed = ((performance.now() - t0) / 1000).toFixed(2);
    renderEvaluationReport(parsed, subject, elapsed);

    const sheetUpdate = await postToSheet({
      action: "saveEvaluation",
      email: activeSession.email,
      subject,
      paper,
      marksAwarded: parsed.marksAwarded,
      maxMarks: parsed.maxMarks,
      percentage: parsed.percentage,
      grade: parsed.grade
    });
    if (sheetUpdate.ok && sheetUpdate.totalEvaluations !== undefined) {
      activeSession.totalEvaluations = sheetUpdate.totalEvaluations;
      activeSession.avgScore = sheetUpdate.avgScore;
      localStorage.setItem("vwe_session_user", JSON.stringify(activeSession));
      updateProfileBanner();
    }
  } catch (err) {
    clearInterval(timer);
    document.getElementById("reportLoadingState").classList.add("hidden");
    document.getElementById("reportEmptyState").classList.remove("hidden");
    showCustomPopup("Evaluation Failed", err.message, true);
  }
}

function renderEvaluationReport(data, subject, elapsed) {
  document.getElementById("reportLoadingState").classList.add("hidden");
  document.getElementById("reportResultState").classList.remove("hidden");

  document.getElementById("resSubjectBadge").textContent = subject.split("(")[0].trim();
  document.getElementById("resTimeBadge").textContent = `${elapsed}s`;
  document.getElementById("resMarksAwarded").textContent = data.marksAwarded ?? 0;
  document.getElementById("resMaxMarks").textContent = data.maxMarks ?? 0;

  const pct = data.percentage ?? Math.round(((data.marksAwarded || 0) / (data.maxMarks || 1)) * 100);
  document.getElementById("resPercentCircle").textContent = `${pct}%`;
  document.getElementById("resGradeText").textContent = `Grade: ${data.grade || "Graded"}`;
  document.getElementById("resTranscription").textContent = data.transcription || "-";

  const stepsBox = document.getElementById("resStepsList");
  stepsBox.innerHTML = "";
  (data.stepsBreakdown || []).forEach(st => {
    const col = st.status === "correct" ? "emerald" : st.status === "partial" ? "amber" : "rose";
    stepsBox.innerHTML += `
      <div class="p-3 rounded-xl border border-vwe-500/25 bg-slate-950/70 space-y-1">
        <div class="flex items-center justify-between gap-2">
          <span class="text-xs font-bold text-white">Step ${st.stepNumber}: ${st.description}</span>
          <span class="px-2 py-0.5 rounded bg-${col}-950 text-${col}-300 border border-${col}-500/30 text-[10px] font-bold">+${st.marksGiven}/${st.marksAllocated}</span>
        </div>
        <p class="text-[11px] text-gray-400 italic">${st.comment || ""}</p>
      </div>`;
  });

  document.getElementById("resStrengthsList").innerHTML = (data.strengths || ["Attempted"]).map(x => `<li>${x}</li>`).join("");
  document.getElementById("resDeductionsList").innerHTML = (data.deductionsAndMissingPoints || ["None"]).map(x => `<li>${x}</li>`).join("");
  document.getElementById("resModelAnswer").textContent = data.officialCbseModelAnswer || "N/A";
}

function exportReportPdf() {
  html2pdf().set({
    margin: 0.4,
    filename: "VWE_Board_Report.pdf",
    image: { type: "jpeg", quality: 0.98 },
    html2canvas: { scale: 2, backgroundColor: "#060d09" },
    jsPDF: { unit: "in", format: "a4", orientation: "portrait" }
  }).from(document.getElementById("reportPrintableArea")).save();
}

function copyReportText() {
  navigator.clipboard.writeText(document.getElementById("reportPrintableArea").innerText);
  showCustomPopup("Copied", "Evaluation report copied to clipboard.");
}
