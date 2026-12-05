const QR_UNLOCK_STORAGE_KEY = "vwe_qr_scan_unlocked";
let qrUnlocked = localStorage.getItem(QR_UNLOCK_STORAGE_KEY) === "true";

function isQrScanUnlocked() {
  return qrUnlocked || localStorage.getItem(QR_UNLOCK_STORAGE_KEY) === "true";
}

function setQrScanUnlocked(unlocked) {
  qrUnlocked = Boolean(unlocked);
  if (qrUnlocked) {
    localStorage.setItem(QR_UNLOCK_STORAGE_KEY, "true");
  } else {
    localStorage.removeItem(QR_UNLOCK_STORAGE_KEY);
  }
  const hint = document.getElementById("qrScanHint");
  if (hint) {
    hint.textContent = qrUnlocked
      ? "QR verified — scan access unlocked"
      : "Scan the VWE QR code to unlock scanning";
  }
}

function rotateCanvas90(srcCanvas, times = 1) {
  const steps = ((times % 4) + 4) % 4;
  let curr = srcCanvas;
  for (let s = 0; s < steps; s++) {
    const out = document.createElement("canvas");
    out.width = curr.height;
    out.height = curr.width;
    const ctx = out.getContext("2d");
    ctx.translate(out.width / 2, out.height / 2);
    ctx.rotate(Math.PI / 2);
    ctx.drawImage(curr, -curr.width / 2, -curr.height / 2);
    curr = out;
  }
  return curr;
}

function scoreQrInCanvas(orientedCanvas) {
  const work = document.createElement("canvas");
  work.width = 400;
  work.height = 283;
  const ctx = work.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(orientedCanvas, 0, 0, work.width, work.height);

  const img = ctx.getImageData(0, 0, work.width, work.height).data;
  const cw = work.width;
  const ch = work.height;

  let sumLum = 0;
  let samples = 0;
  for (let i = 0; i < img.length; i += 16) {
    sumLum += 0.299 * img[i] + 0.587 * img[i + 1] + 0.114 * img[i + 2];
    samples++;
  }
  const avgLum = sumLum / Math.max(1, samples);
  const darkThresh = Math.min(215, Math.max(95, avgLum * 0.8));

  const isDarkAt = (x, y) => {
    const px = Math.max(0, Math.min(cw - 1, Math.floor(x)));
    const py = Math.max(0, Math.min(ch - 1, Math.floor(y)));
    const idx = (py * cw + px) * 4;
    const lum = 0.299 * img[idx] + 0.587 * img[idx + 1] + 0.114 * img[idx + 2];
    return lum < darkThresh;
  };

  let bestScore = 0;
  const qrBoxW = cw * 0.16;
  const qrBoxH = ch * 0.18;

  for (let oy = 0.01; oy <= 0.12; oy += 0.025) {
    for (let ox = 0.03; ox <= 0.30; ox += 0.035) {
      const x0 = cw * ox;
      const y0 = ch * oy;
      const cellW = qrBoxW / 25;
      const cellH = qrBoxH / 25;

      let darkCount = 0;
      let matrixMatch = 0;
      let finderMatch = 0;
      let finderTotal = 0;

      for (let gy = 0; gy < 25; gy++) {
        for (let gx = 0; gx < 25; gx++) {
          const bit = isDarkAt(x0 + (gx + 0.5) * cellW, y0 + (gy + 0.5) * cellH) ? "1" : "0";
          if (bit === "1") darkCount++;
          if (bit === VWE_QR_MATRIX[gy][gx]) matrixMatch++;
          if (gx < 7 && gy < 7) {
            if (bit === VWE_QR_MATRIX[gy][gx]) finderMatch++;
            finderTotal++;
          }
        }
      }

      const density = darkCount / 625;
      if (density > 0.2 && density < 0.8) {
        const acc = matrixMatch / 625;
        const finderAcc = finderMatch / Math.max(1, finderTotal);
        const combined = acc * 0.65 + finderAcc * 0.35;
        if (combined > bestScore) bestScore = combined;
      }
    }
  }

  return bestScore;
}

function inspectSheetFeatures(sourceEl) {
  const w = sourceEl.width || sourceEl.videoWidth;
  const h = sourceEl.height || sourceEl.videoHeight;
  if (!w || !h) {
    return { valid: false, orientedCanvas: null, reason: GENUINE_SHEET_MSG };
  }

  const baseCanvas = document.createElement("canvas");
  baseCanvas.width = w;
  baseCanvas.height = h;
  baseCanvas.getContext("2d").drawImage(sourceEl, 0, 0, w, h);

  let best = { score: 0, canvas: baseCanvas };
  for (let rot = 0; rot < 4; rot++) {
    const candidate = rot === 0 ? baseCanvas : rotateCanvas90(baseCanvas, rot);
    const s = scoreQrInCanvas(candidate);
    if (s > best.score) {
      best = { score: s, canvas: candidate };
    }
  }

  const qrMatched = best.score >= 0.45;
  if (qrMatched) {
    setQrScanUnlocked(true);
  }

  const valid = qrMatched || isQrScanUnlocked();
  return {
    valid,
    qrMatched,
    score: best.score,
    orientedCanvas: best.canvas,
    reason: valid ? "QR verified — scan unlocked." : GENUINE_SHEET_MSG
  };
}

function attemptQrGatedCapture() {
  const video = document.getElementById("qrVideoEl");
  const check = inspectSheetFeatures(video);

  if (!check.valid) {
    closeQrCamera();
    return showCustomPopup(GENUINE_SHEET_MSG, GENUINE_SHEET_MSG, true);
  }

  const snapCanvas = check.orientedCanvas || document.createElement("canvas");
  if (!check.orientedCanvas && video.videoWidth && video.videoHeight) {
    snapCanvas.width = video.videoWidth;
    snapCanvas.height = video.videoHeight;
    snapCanvas.getContext("2d").drawImage(video, 0, 0);
  }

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
// Default Apps Script Web App URL (can also be set in the Sheet URL modal)
const DEFAULT_SHEETS_URL = "https://script.google.com/macros/s/AKfycbx6GQvE8fnN9Ck4SS2LZki-fGHsVFfUH52W_Q8j1kZHw8k4frv5iMSp69nIwI_KrjYk4A/exec";

let sheetsEndpointUrl = localStorage.getItem("vwe_sheets_endpoint") || DEFAULT_SHEETS_URL;
let runtimeGeminiKey = "";
let activeSession = JSON.parse(localStorage.getItem("vwe_session_user") || "null");
let attachedSheets = [];
let qrStream = null;
let authMode = "login";

// Exact 25x25 QR matrix from your paper.html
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

const GENUINE_SHEET_MSG = "Buy genuine board answer sheet";

window.addEventListener("DOMContentLoaded", () => {
  const paperSel = document.getElementById("paperNumberSelect");
  for (let i = 1; i <= 19; i++) {
    const opt = document.createElement("option");
    opt.value = `Sample Paper ${i}`;
    opt.textContent = `Paper ${String(i).padStart(2, "0")}`;
    paperSel.appendChild(opt);
  }

  document.getElementById("sheetsWebAppUrlInput").value = sheetsEndpointUrl;
  renderPaperModalAssets();
  runBootLoading();
});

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

// ==================== MAXIMUM-FEATURE SHEET & QR VERIFIER ====================
/**
 * Samples a 25x25 grid from the top-left QR zone and compares against VWE_QR_MATRIX
 * + checks overall sheet features (corners, vertical margins, horizontal ruled lines, top-right VWE mark).
 */
function inspectSheetFeatures(sourceEl) {
  const w = sourceEl.width || sourceEl.videoWidth;
  const h = sourceEl.height || sourceEl.videoHeight;
  if (!w || !h) {
    return { valid: false, score: 0, maxScore: 5, reason: GENUINE_SHEET_MSG };
  }

  const work = document.createElement("canvas");
  work.width = 400;
  work.height = 283; // ~A4 landscape aspect ratio
  const ctx = work.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(sourceEl, 0, 0, work.width, work.height);

  const img = ctx.getImageData(0, 0, work.width, work.height).data;
  const cw = work.width;
  const ch = work.height;

  const isDarkAt = (x, y, threshold = 135) => {
    const px = Math.max(0, Math.min(cw - 1, Math.floor(x)));
    const py = Math.max(0, Math.min(ch - 1, Math.floor(y)));
    const idx = (py * cw + px) * 4;
    const lum = 0.299 * img[idx] + 0.587 * img[idx + 1] + 0.114 * img[idx + 2];
    return lum < threshold;
  };

  let score = 0;
  const maxScore = 5;

  // 1. Top-left QR code 25x25 matrix & finder verification
  const qrX0 = cw * 0.105;
  const qrY0 = ch * 0.025;
  const qrSize = Math.min(cw * 0.085, ch * 0.11);
  const cellW = qrSize / 25;
  const cellH = qrSize / 25;

  let qrDark = 0;
  let finderMatch = 0;
  let finderTotal = 0;
  let matrixMatch = 0;
  let matrixTotal = 0;

  for (let gy = 0; gy < 25; gy++) {
    for (let gx = 0; gx < 25; gx++) {
      const bit = isDarkAt(qrX0 + (gx + 0.5) * cellW, qrY0 + (gy + 0.5) * cellH, 135) ? "1" : "0";
      if (bit === "1") qrDark++;
      if (bit === VWE_QR_MATRIX[gy][gx]) matrixMatch++;
      matrixTotal++;

      if (gx < 7 && gy < 7) {
        if (bit === VWE_QR_MATRIX[gy][gx]) finderMatch++;
        finderTotal++;
      }
    }
  }

  const qrDensity = qrDark / 625;
  const finderAcc = finderMatch / Math.max(1, finderTotal);
  const matrixAcc = matrixMatch / Math.max(1, matrixTotal);
  const qrOk = qrDensity > 0.22 && qrDensity < 0.78 && finderAcc >= 0.65 && matrixAcc >= 0.52;
  if (qrOk) score++;

  // 2. Corner alignment marks (3+ of 4 corners showing dark alignment markings)
  const corners = [
    [cw * 0.015, ch * 0.02, cw * 0.065, ch * 0.09],
    [cw * 0.935, ch * 0.02, cw * 0.985, ch * 0.09],
    [cw * 0.015, ch * 0.90, cw * 0.065, ch * 0.98],
    [cw * 0.935, ch * 0.90, cw * 0.985, ch * 0.98]
  ];
  let cornersDetected = 0;
  for (const [x0, y0, x1, y1] of corners) {
    let hits = 0;
    for (let y = Math.floor(y0); y < Math.floor(y1); y += 2) {
      for (let x = Math.floor(x0); x < Math.floor(x1); x += 2) {
        if (isDarkAt(x, y, 130)) hits++;
      }
    }
    if (hits >= 10) cornersDetected++;
  }
  const cornersOk = cornersDetected >= 3;
  if (cornersOk) score++;

  // 3. Left & right vertical margin lines (~9.4% and ~90.6% width)
  let leftHits = 0;
  let rightHits = 0;
  let vertSamples = 0;
  for (let y = Math.floor(ch * 0.15); y < Math.floor(ch * 0.85); y += 3) {
    vertSamples++;
    let lFound = false;
    let rFound = false;
    for (let dx = -4; dx <= 4; dx++) {
      if (isDarkAt(cw * 0.094 + dx, y, 140)) lFound = true;
      if (isDarkAt(cw * 0.906 + dx, y, 140)) rFound = true;
    }
    if (lFound) leftHits++;
    if (rFound) rightHits++;
  }
  const marginsOk = (leftHits / Math.max(1, vertSamples)) >= 0.5 && (rightHits / Math.max(1, vertSamples)) >= 0.5;
  if (marginsOk) score++;

  // 4. Horizontal ruled lines across writing area
  let ruledHits = 0;
  for (let y = Math.floor(ch * 0.14); y < Math.floor(ch * 0.90); y += 2) {
    let darkAcross = 0;
    for (let x = Math.floor(cw * 0.12); x < Math.floor(cw * 0.88); x += 5) {
      if (isDarkAt(x, y, 155)) darkAcross++;
    }
    const colsChecked = Math.floor((cw * 0.76) / 5);
    if (darkAcross / Math.max(1, colsChecked) >= 0.45) ruledHits++;
  }
  const ruledOk = ruledHits >= 12;
  if (ruledOk) score++;

  // 5. Top-right VWE mark in header
  let vweDark = 0;
  for (let y = Math.floor(ch * 0.025); y < Math.floor(ch * 0.12); y += 2) {
    for (let x = Math.floor(cw * 0.79); x < Math.floor(cw * 0.90); x += 2) {
      if (isDarkAt(x, y, 175)) vweDark++;
    }
  }
  const topRightVweOk = vweDark >= 12;
  if (topRightVweOk) score++;

  // Require QR + maximum sheet features (at least 4 out of 5 features)
  const valid = qrOk && score >= 4;

  return {
    valid,
    score,
    maxScore,
    reason: valid ? "Genuine VWE board answer sheet verified." : GENUINE_SHEET_MSG
  };
}

// ==================== QR-GATED CAMERA SCANNER ====================
async function openQrCamera() {
  toggleModal("qrCameraModal", true);
  try {
    qrStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } }
    });
    document.getElementById("qrVideoEl").srcObject = qrStream;
  } catch (err) {
    closeQrCamera();
    showCustomPopup("Camera Error", "Unable to access camera: " + err.message, true);
  }
}

function closeQrCamera() {
  if (qrStream) {
    qrStream.getTracks().forEach(t => t.stop());
    qrStream = null;
  }
  toggleModal("qrCameraModal", false);
}

function attemptQrGatedCapture() {
  const video = document.getElementById("qrVideoEl");
  const check = inspectSheetFeatures(video);

  if (!check.valid) {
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

        const check = inspectSheetFeatures(c);
        if (!check.valid) {
          showCustomPopup(GENUINE_SHEET_MSG, `${GENUINE_SHEET_MSG} (Page ${p} failed sheet verification).`, true);
          continue;
        }

        const url = compressCanvasToJpeg(c);
        attachedSheets.push({ name: `${file.name} P${p}`, base64: url.split(",")[1], mimeType: "image/jpeg", preview: url });
      }
      renderAttachedSheets();
    } else if (file.type.startsWith("image/")) {
      const img = new Image();
      img.onload = () => {
        const check = inspectSheetFeatures(img);
        if (!check.valid) {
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

    // Save metrics to single Google Sheet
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
