'use strict';

(function initLoginPage() {
  const byId = (id) => document.getElementById(id);

  const authCard = byId('auth-card');
  const authWorkflow = byId('auth-workflow');
  const form = byId('login-form');
  const heading = byId('auth-heading');
  const subtitle = byId('auth-subtitle');
  const noticeEl = byId('auth-notice');
  const errorEl = byId('auth-error');
  const blockedBox = byId('setup-blocked-box');

  const setupCodeGroup = byId('setup-code-group');
  const setupCodeInput = byId('login-setup-code');
  const fullNameGroup = byId('fullname-group');
  const fullNameInput = byId('login-fullname');
  const usernameInput = byId('login-username');
  const usernameHint = byId('username-hint');
  const passwordInput = byId('login-password');
  const passwordHint = byId('password-hint');
  const strengthWrap = byId('password-strength-wrap');
  const strengthLabel = byId('password-strength-label');
  const confirmGroup = byId('confirm-password-group');
  const confirmInput = byId('login-confirm-password');
  const registerPolicyNote = byId('register-policy-note');
  const accessCaption = byId('auth-access-caption');

  const toggleBtn = byId('toggle-password');
  const toggleConfirmBtn = byId('toggle-confirm-password');

  const submitBtn = byId('login-submit');
  const submitLabel = submitBtn ? submitBtn.querySelector('.btn-label') : null;
  const switchWrap = byId('auth-mode-switch');
  const switchPrompt = byId('auth-switch-prompt');
  const switchBtn = byId('auth-switch-btn');

  // Modes: 'signin' | 'register' | 'setup'
  let mode = 'signin';
  let busy = false;

  const prefersReducedMotion = () =>
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function setSubmitText(text) {
    if (submitLabel) submitLabel.textContent = text;
    else if (submitBtn) submitBtn.textContent = text;
  }

  if (typeof PinoyMotion !== 'undefined') {
    PinoyMotion.init();
    PinoyMotion.animateLoginEntrance();
  }

  function showNotice(msg, tone = 'info') {
    if (!noticeEl) return;
    noticeEl.textContent = msg || '';
    noticeEl.className = 'auth-notice' + (tone === 'warn' ? ' warn' : tone === 'ok' ? ' ok' : '');
    noticeEl.hidden = !msg;
  }

  function showError(msg) {
    if (!errorEl) return;
    errorEl.textContent = msg || '';
    errorEl.hidden = !msg;
    if (msg && typeof PinoyMotion !== 'undefined') {
      PinoyMotion.animateLoginError(errorEl);
    }
  }

  function clearFieldErrors() {
    [setupCodeInput, fullNameInput, usernameInput, passwordInput, confirmInput].forEach((inp) => {
      if (inp) inp.removeAttribute('aria-invalid');
    });
    showError('');
  }

  function evaluatePasswordStrength(val) {
    if (!val) return { score: 0, text: 'Enter at least 8 characters', tone: '' };
    if (val.length < 8) return { score: 1, text: `Too short (${val.length}/8 chars)`, tone: 'weak' };
    let score = 1;
    if (val.length >= 10) score++;
    if (/[a-z]/.test(val) && /[A-Z]/.test(val)) score++;
    if (/\d/.test(val) && /[^A-Za-z0-9]/.test(val)) score++;
    else if (/\d/.test(val) || /[^A-Za-z0-9]/.test(val)) score = Math.max(score, 2);
    score = Math.min(4, score);
    const map = {
      1: { text: 'Fair — add uppercase, numbers, or symbols', tone: 'fair' },
      2: { text: 'Fair — add mixed characters or length', tone: 'fair' },
      3: { text: 'Good password strength', tone: 'good' },
      4: { text: 'Strong password', tone: 'strong' },
    };
    return { score, ...map[score] };
  }

  function updatePasswordStrength() {
    if (!strengthWrap || strengthWrap.hidden) return;
    const res = evaluatePasswordStrength(passwordInput ? passwordInput.value : '');
    strengthWrap.dataset.tone = res.tone;
    strengthWrap.querySelectorAll('.pw-seg').forEach((seg) => {
      const idx = Number(seg.dataset.seg);
      seg.classList.toggle('active', idx <= res.score);
    });
    if (strengthLabel) strengthLabel.textContent = res.text;
  }

  function setLoading(loading) {
    busy = loading;
    if (!submitBtn) return;
    submitBtn.disabled = loading;
    submitBtn.setAttribute('aria-busy', loading ? 'true' : 'false');
    if (switchBtn) switchBtn.disabled = loading;
    if (loading) {
      setSubmitText(
        mode === 'setup'
          ? 'Creating administrator…'
          : mode === 'register'
            ? 'Submitting request…'
            : 'Signing in…',
      );
    } else {
      submitBtn.classList.remove('is-success');
      setSubmitText(
        mode === 'setup'
          ? 'Create administrator'
          : mode === 'register'
            ? 'Create account'
            : 'Sign in',
      );
    }
  }

  function animateWorkflowTransition(applyDom) {
    if (!authCard || !authWorkflow || prefersReducedMotion() || typeof authCard.animate !== 'function') {
      applyDom();
      return;
    }
    const startHeight = authCard.getBoundingClientRect().height;
    applyDom();
    const endHeight = authCard.getBoundingClientRect().height;
    if (Math.abs(endHeight - startHeight) > 4) {
      authCard.animate(
        [{ height: `${startHeight}px` }, { height: `${endHeight}px` }],
        { duration: 240, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
      );
    }
    authWorkflow.animate(
      [
        { opacity: 0.48, transform: 'translateY(6px)' },
        { opacity: 1, transform: 'translateY(0)' },
      ],
      { duration: 220, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    );
  }

  function applyAuthMode(nextMode, { preserveNotice = false, focusTarget = true } = {}) {
    mode = nextMode;
    clearFieldErrors();
    if (!preserveNotice) showNotice('');

    animateWorkflowTransition(() => {
      const isSetup = mode === 'setup';
      const isRegister = mode === 'register';

      if (authCard) authCard.dataset.mode = mode;

      setupCodeGroup.hidden = !isSetup;
      setupCodeInput.required = isSetup;

      fullNameGroup.hidden = !isRegister;
      fullNameInput.required = isRegister;

      usernameHint.hidden = !isRegister;
      if (isRegister) {
        usernameInput.setAttribute('aria-describedby', 'username-hint');
      } else {
        usernameInput.removeAttribute('aria-describedby');
      }

      passwordHint.hidden = !(isSetup || isRegister);
      strengthWrap.hidden = !(isSetup || isRegister);
      confirmGroup.hidden = !isRegister;
      confirmInput.required = isRegister;
      registerPolicyNote.hidden = !isRegister;
      if (accessCaption) accessCaption.hidden = isRegister;

      if (isSetup) {
        document.title = 'Initial Setup | Pinoyflux';
        heading.textContent = 'Initial setup.';
        subtitle.textContent =
          'Authorize local provisioning to create the primary administrator account.';
        passwordInput.setAttribute('autocomplete', 'new-password');
        passwordInput.setAttribute('aria-describedby', 'password-hint');
        passwordInput.setAttribute('enterkeyhint', 'done');
        setSubmitText('Create administrator');
        switchWrap.hidden = true;
      } else if (isRegister) {
        document.title = 'Create account | Pinoyflux';
        heading.textContent = 'Create account.';
        subtitle.textContent = 'Request read-only Viewer access to Pinoyflux.';
        passwordInput.setAttribute('autocomplete', 'new-password');
        passwordInput.setAttribute('aria-describedby', 'password-hint');
        passwordInput.setAttribute('enterkeyhint', 'next');
        setSubmitText('Create account');
        switchWrap.hidden = false;
        switchPrompt.textContent = 'Already have an account?';
        switchBtn.textContent = 'Return to Sign in';
      } else {
        document.title = 'Sign in | Pinoyflux';
        heading.textContent = 'Welcome back.';
        subtitle.textContent = 'Sign in to your Pinoyflux control center.';
        passwordInput.setAttribute('autocomplete', 'current-password');
        passwordInput.removeAttribute('aria-describedby');
        passwordInput.setAttribute('enterkeyhint', 'done');
        setSubmitText('Sign in');
        switchWrap.hidden = false;
        switchPrompt.textContent = 'Need workstation access?';
        switchBtn.textContent = 'Create an account';
      }

      updatePasswordStrength();
      if (typeof PinoyMotion !== 'undefined' && typeof PinoyMotion.refreshIcons === 'function') {
        PinoyMotion.refreshIcons();
      }
    });

    if (focusTarget) {
      if (mode === 'setup' && setupCodeInput) setupCodeInput.focus();
      else if (mode === 'register' && fullNameInput) fullNameInput.focus();
      else if (usernameInput) usernameInput.focus();
    }
  }

  function configureFromServer(info) {
    if (info.authenticated) {
      window.location.replace('/');
      return;
    }

    if (info.setupRequired && info.setupBlockedByProxy) {
      document.title = 'Initial Setup Required | Pinoyflux';
      heading.textContent = 'Setup restricted.';
      subtitle.textContent = 'Administrator provisioning must be completed locally.';
      blockedBox.hidden = false;
      form.hidden = true;
      switchWrap.hidden = true;
      return;
    }

    blockedBox.hidden = true;
    form.hidden = false;

    const params = new URLSearchParams(window.location.search);
    if (info.setupRequired) {
      applyAuthMode('setup', { preserveNotice: true });
    } else if (params.get('mode') === 'register') {
      applyAuthMode('register', { preserveNotice: true });
    } else {
      applyAuthMode('signin', { preserveNotice: true });
    }
  }

  const params = new URLSearchParams(window.location.search);
  if (params.get('expired') === '1') {
    showNotice('Your session expired. Sign in again to continue.');
  } else if (params.get('signedout') === '1') {
    showNotice('You have been signed out.');
  }

  function bindPasswordToggle(btn, inputEl, fieldLabel) {
    if (!btn || !inputEl) return;
    btn.addEventListener('click', () => {
      const showing = inputEl.type === 'text';
      inputEl.type = showing ? 'password' : 'text';
      btn.setAttribute('aria-pressed', showing ? 'false' : 'true');
      btn.setAttribute('aria-label', showing ? `Show ${fieldLabel}` : `Hide ${fieldLabel}`);
      btn.classList.toggle('is-showing', !showing);
    });
  }

  bindPasswordToggle(toggleBtn, passwordInput, 'password');
  bindPasswordToggle(toggleConfirmBtn, confirmInput, 'confirm password');

  if (switchBtn) {
    switchBtn.addEventListener('click', () => {
      if (busy || mode === 'setup') return;
      if (confirmInput) confirmInput.value = '';
      if (passwordInput) passwordInput.value = '';
      applyAuthMode(mode === 'register' ? 'signin' : 'register');
    });
  }

  [setupCodeInput, fullNameInput, usernameInput, passwordInput, confirmInput].forEach((inp) => {
    if (!inp) return;
    inp.addEventListener('input', () => {
      inp.removeAttribute('aria-invalid');
      if (!errorEl.hidden) showError('');
      if (inp === passwordInput) updatePasswordStrength();
    });
  });

  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (busy) return;
      clearFieldErrors();
      showNotice('');

      const setupCode = setupCodeInput ? setupCodeInput.value.trim() : '';
      const fullName = fullNameInput ? fullNameInput.value.trim() : '';
      const username = usernameInput.value.trim().toLowerCase();
      const password = passwordInput.value;
      const confirmPassword = confirmInput ? confirmInput.value : '';

      if (mode === 'setup' && !setupCode) {
        setupCodeInput.setAttribute('aria-invalid', 'true');
        showError('Enter the setup authorization code shown in the local server console.');
        setupCodeInput.focus();
        return;
      }
      if (mode === 'register') {
        if (fullName.length < 2 || fullName.length > 80) {
          fullNameInput.setAttribute('aria-invalid', 'true');
          showError('Enter your full name (2–80 characters).');
          fullNameInput.focus();
          return;
        }
        if (!/^[a-z0-9._-]{3,32}$/.test(username)) {
          usernameInput.setAttribute('aria-invalid', 'true');
          showError('Username must be 3–32 characters (letters, numbers, dot, dash, underscore).');
          usernameInput.focus();
          return;
        }
        if (password.length < 8) {
          passwordInput.setAttribute('aria-invalid', 'true');
          showError('Password must be at least 8 characters long.');
          passwordInput.focus();
          return;
        }
        if (password !== confirmPassword) {
          confirmInput.setAttribute('aria-invalid', 'true');
          showError('Passwords do not match.');
          confirmInput.focus();
          return;
        }
      } else {
        if (!username) {
          usernameInput.setAttribute('aria-invalid', 'true');
          showError('Enter your username.');
          usernameInput.focus();
          return;
        }
        if (!password || (mode === 'setup' && password.length < 8)) {
          passwordInput.setAttribute('aria-invalid', 'true');
          showError(
            mode === 'setup'
              ? 'Password must be at least 8 characters long.'
              : 'Enter your password.',
          );
          passwordInput.focus();
          return;
        }
      }

      setLoading(true);
      try {
        if (mode === 'register') {
          const res = await LiveSource.authRegister({
            fullName,
            username,
            password,
            confirmPassword,
          });
          fullNameInput.value = '';
          passwordInput.value = '';
          confirmInput.value = '';
          usernameInput.value = res.user?.username || username;
          setLoading(false);
          applyAuthMode('signin', { preserveNotice: false, focusTarget: false });
          showNotice(
            res.message ||
              `Account request submitted for "${username}". An administrator must approve Viewer access before you can sign in.`,
            'ok',
          );
          passwordInput.focus();
          return;
        }

        if (mode === 'setup') {
          await LiveSource.authSetup(username, password, setupCode);
        } else {
          await LiveSource.authLogin(username, password);
        }

        passwordInput.value = '';
        if (setupCodeInput) setupCodeInput.value = '';
        if (submitBtn) {
          submitBtn.setAttribute('aria-busy', 'false');
          submitBtn.classList.add('is-success');
          setSubmitText('Authenticated — Opening Console…');
        }
        if (typeof PinoyMotion !== 'undefined') {
          await PinoyMotion.animateLoginSuccess();
        }
        window.location.replace('/');
      } catch (err) {
        setLoading(false);
        if (err.code === 'ACCOUNT_PENDING') {
          showNotice(err.message, 'warn');
          passwordInput.value = '';
          return;
        }
        showError(err.message || 'Authentication failed.');
        if (mode === 'setup' && err.status === 403 && setupCodeInput) {
          setupCodeInput.setAttribute('aria-invalid', 'true');
          setupCodeInput.focus();
        } else if (mode === 'register' && err.status === 409) {
          usernameInput.setAttribute('aria-invalid', 'true');
          usernameInput.focus();
          usernameInput.select();
        } else {
          passwordInput.setAttribute('aria-invalid', 'true');
          passwordInput.focus();
          passwordInput.select();
        }
      }
    });
  }

  LiveSource.authMe()
    .then(configureFromServer)
    .catch(() => {
      showError('Unable to reach the Pinoyflux server. Confirm the local service is running.');
    });
})();
