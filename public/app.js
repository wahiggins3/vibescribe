(function () {
  'use strict';

  const FUNCTIONS_BASE = 'https://vibescribe-86298.web.app';
  const AUDIO_EXTS = ['.mp3', '.m4a', '.wav', '.flac', '.aac', '.ogg'];

  // ── URL params ─────────────────────────────────────────────────────────
  const params = new URLSearchParams(window.location.search);
  const SESSION_ID   = params.get('session')   || '';
  const FILE_NAME    = params.get('file_name') || 'Unknown file';
  const FILE_EXT     = (params.get('file_ext') || '').toLowerCase();
  const REDIRECT_URL = params.get('redirect')  || '';

  // ── State ──────────────────────────────────────────────────────────────
  let selectedFolderId   = null;
  let selectedFolderName = null;
  let pickerActive       = false;

  // ── DOM refs ───────────────────────────────────────────────────────────
  const $ = (id) => document.getElementById(id);
  const fileIconEl        = $('file-icon');
  const fileNameEl        = $('file-name');
  const pickerWrapper     = $('picker-wrapper');
  const pickerContainer   = $('picker-container');
  const selectedFolderEl  = $('selected-folder');
  const selectedFolderNameEl = $('selected-folder-name');
  const changeFolderBtn   = $('change-folder-btn');
  const videoActionSection= $('video-action-section');
  const chaptersToggle    = $('chapters-toggle');
  const transcribeBtn     = $('transcribe-btn');
  const errorMsgEl        = $('error-msg');
  const viewForm          = $('view-form');
  const viewProcessing    = $('view-processing');
  const viewError         = $('view-error');
  const returnLink        = $('return-to-box-link');

  // ── Init ───────────────────────────────────────────────────────────────
  function init() {
    if (!SESSION_ID) {
      showErrorView('Invalid session. Please close this window and try again from Box.');
      return;
    }

    fileNameEl.textContent = FILE_NAME;
    fileIconEl.textContent = AUDIO_EXTS.includes(FILE_EXT) ? '🔊' : '🎬';

    // Set up return link
    if (REDIRECT_URL) {
      returnLink.href = REDIRECT_URL;
    } else {
      returnLink.addEventListener('click', (e) => { e.preventDefault(); window.close(); });
    }

    // Output radio change
    document.querySelectorAll('input[name="output"]').forEach((r) =>
      r.addEventListener('change', handleOutputChange)
    );

    // Change folder button
    changeFolderBtn.addEventListener('click', () => {
      selectedFolderEl.classList.add('hidden');
      pickerContainer.innerHTML = '';
      selectedFolderId = null;
      selectedFolderName = null;
      pickerActive = false;
      updateTranscribeBtn();
      openPicker();
    });

    // Transcribe button
    transcribeBtn.addEventListener('click', handleTranscribe);

    // Default "same folder" is already valid
    transcribeBtn.disabled = false;
  }

  // ── Output folder logic ────────────────────────────────────────────────
  function handleOutputChange() {
    const val = document.querySelector('input[name="output"]:checked').value;
    if (val === 'custom') {
      pickerWrapper.classList.remove('hidden');
      videoActionSection.classList.remove('hidden');
      if (!pickerActive && !selectedFolderId) openPicker();
    } else {
      pickerWrapper.classList.add('hidden');
      videoActionSection.classList.add('hidden');
      selectedFolderId = null;
    }
    updateTranscribeBtn();
  }

  function updateTranscribeBtn() {
    const val = document.querySelector('input[name="output"]:checked').value;
    transcribeBtn.disabled = val === 'custom' && !selectedFolderId;
  }

  // ── Box Picker ─────────────────────────────────────────────────────────
  async function openPicker() {
    pickerActive = true;
    pickerContainer.innerHTML = '<p class="picker-loading">Loading folder browser…</p>';

    let accessToken;
    try {
      const resp = await fetch(
        `${FUNCTIONS_BASE}/vibescribeSession?session=${encodeURIComponent(SESSION_ID)}`
      );
      if (!resp.ok) {
        const data = await resp.json().catch(() => ({}));
        throw new Error(data.error || `Could not load folder browser (${resp.status})`);
      }
      ({ access_token: accessToken } = await resp.json());
    } catch (err) {
      pickerContainer.innerHTML = `<p class="picker-error">${err.message}</p>`;
      pickerActive = false;
      return;
    }

    pickerContainer.innerHTML = '';

    // Box UI Elements — try ContentPicker first, fall back to FilePicker
    const PickerClass = window.Box && (window.Box.ContentPicker || window.Box.FilePicker);
    if (!PickerClass) {
      pickerContainer.innerHTML = '<p class="picker-error">Box folder browser unavailable. Please check your network and try again.</p>';
      pickerActive = false;
      return;
    }

    const picker = new PickerClass();

    picker.addListener('choose', (items) => {
      const folder = items[0];
      selectedFolderId   = folder.id;
      selectedFolderName = folder.name;
      selectedFolderNameEl.textContent = folder.name;
      selectedFolderEl.classList.remove('hidden');
      pickerContainer.innerHTML = '';
      updateTranscribeBtn();
    });

    picker.addListener('cancel', () => {
      if (!selectedFolderId) {
        // Revert to "same folder"
        document.querySelector('input[name="output"][value="same"]').checked = true;
        pickerWrapper.classList.add('hidden');
        videoActionSection.classList.add('hidden');
        updateTranscribeBtn();
      }
      pickerActive = false;
    });

    picker.show('0', accessToken, {
      container: '#picker-container',
      type: 'folder',
      mode: 'pick',
      logoUrl: 'box',
      canUpload: false,
      canSetShareAccess: false,
      canCreateNewFolder: false,
      defaultToUpload: false,
    });
  }

  // ── Transcribe ─────────────────────────────────────────────────────────
  async function handleTranscribe() {
    transcribeBtn.disabled = true;
    errorMsgEl.classList.add('hidden');

    const outputVal    = document.querySelector('input[name="output"]:checked').value;
    const videoAction  = document.querySelector('input[name="video-action"]:checked')?.value || 'keep';
    const chaptersEnabled = chaptersToggle.checked;

    const body = {
      session_id:       SESSION_ID,
      output_folder_id: outputVal === 'custom' ? selectedFolderId : null,
      video_action:     videoAction,
      chapters_enabled: chaptersEnabled,
    };

    try {
      const resp = await fetch(`${FUNCTIONS_BASE}/vibescribeTrigger`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

      if (resp.status === 202) {
        showProcessingView();
      } else {
        const data = await resp.json().catch(() => ({}));
        throw new Error(data.error || `Unexpected response (${resp.status})`);
      }
    } catch (err) {
      transcribeBtn.disabled = false;
      errorMsgEl.textContent = err.message;
      errorMsgEl.classList.remove('hidden');
    }
  }

  // ── View switching ─────────────────────────────────────────────────────
  function showProcessingView() {
    viewForm.classList.add('hidden');
    viewProcessing.classList.remove('hidden');
  }

  function showErrorView(message) {
    viewForm.classList.add('hidden');
    viewProcessing.classList.add('hidden');
    viewError.classList.remove('hidden');
    $('error-detail').textContent = message;
  }

  init();
})();
