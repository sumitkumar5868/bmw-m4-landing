const MODEL_OPTIONS = ['BMW M4 Competition', 'BMW M5 Competition'];
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const NAME_PATTERN = /^[\p{L}\p{M}][\p{L}\p{M}'’ .-]*$/u;
const PHONE_PATTERN = /^[+\d\s().-]+$/;
const FIELD_ORDER = ['name', 'email', 'phone', 'country', 'city', 'model', 'dealership', 'date'];

function pad(value) {
  return String(value).padStart(2, '0');
}

function todayISO() {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function parseISODate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return date;
}

function formatDate(value) {
  const date = parseISODate(value);
  if (!date) return value;
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  }).format(date);
}

const validators = {
  name: (value) => {
    const name = value.trim().replace(/\s+/g, ' ');
    if (!name) return 'Enter your full name.';
    if (name.length < 2) return 'Enter at least 2 characters.';
    if (name.length > 80) return 'Use 80 characters or fewer.';
    if (!NAME_PATTERN.test(name)) return 'Use letters, spaces, hyphens or apostrophes only.';
    return '';
  },
  email: (value) => {
    const email = value.trim();
    if (!email) return 'Enter your email address.';
    if (email.length > 254 || !EMAIL_PATTERN.test(email)) return 'Enter a valid email address, like alex@example.com.';
    return '';
  },
  phone: (value) => {
    const phone = value.trim();
    if (!phone) return 'Enter your phone number.';
    if (!PHONE_PATTERN.test(phone)) return 'Use digits, spaces, brackets, + or - only.';
    const digits = phone.replace(/\D/g, '');
    if (digits.length < 7 || digits.length > 15) return 'Enter a phone number with 7 to 15 digits.';
    return '';
  },
  country: (value) => {
    const v = value.trim();
    if (!v) return 'Enter your country.';
    if (v.length < 2) return 'Enter at least 2 characters.';
    if (v.length > 60) return 'Use 60 characters or fewer.';
    return '';
  },
  city: (value) => {
    const v = value.trim();
    if (!v) return 'Enter your city.';
    if (v.length < 2) return 'Enter at least 2 characters.';
    if (v.length > 60) return 'Use 60 characters or fewer.';
    return '';
  },
  model: (value) => (MODEL_OPTIONS.includes(value) ? '' : 'Choose a model.'),
  dealership: (value) => (['BMW M Munich', 'BMW M Berlin', 'BMW M London', 'BMW M New York'].includes(value) ? '' : 'Choose a dealership.'),
  date: (value) => {
    if (!value) return 'Choose a preferred date.';
    const date = parseISODate(value);
    if (!date) return 'Enter a valid date.';
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    if (date < today) return 'Choose today or a later date.';
    return '';
  }
};

export function initTestDriveForm() {
  const form = document.getElementById('test-drive-form');
  if (!form) return;

  const success = document.getElementById('td-success');
  const successTitle = document.getElementById('td-success-title');
  const successText = document.getElementById('td-success-text');
  const summaryModel = document.getElementById('td-summary-model');
  const summaryDate = document.getElementById('td-summary-date');
  const submitButton = document.getElementById('td-submit');
  const submitLabel = submitButton ? submitButton.querySelector('.td-submit__label') : null;
  const resetButton = document.getElementById('td-reset');
  const alertBox = document.getElementById('td-alert');

  const fields = {
    name: document.getElementById('td-name'),
    email: document.getElementById('td-email'),
    phone: document.getElementById('td-phone'),
    country: document.getElementById('td-country'),
    city: document.getElementById('td-city'),
    model: document.getElementById('td-model'),
    dealership: document.getElementById('td-dealership'),
    date: document.getElementById('td-date'),
    company: document.getElementById('td-company')
  };
  if (FIELD_ORDER.some((key) => !fields[key])) return;

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const touched = new Set();
  let submitted = false;
  let busy = false;

  const refreshMinDate = () => {
    fields.date.min = todayISO();
  };
  refreshMinDate();

  const showAlert = (message) => {
    if (!alertBox) return;
    alertBox.textContent = message;
    alertBox.hidden = false;
  };

  const hideAlert = () => {
    if (!alertBox) return;
    alertBox.textContent = '';
    alertBox.hidden = true;
  };

  const setFieldError = (name, message) => {
    const field = fields[name];
    if (!field) return;
    const wrap = field.closest('.field');
    const errorEl = document.getElementById(`td-${name}-error`);
    if (wrap) wrap.classList.toggle('is-invalid', Boolean(message));
    field.setAttribute('aria-invalid', message ? 'true' : 'false');
    if (errorEl) errorEl.textContent = message;
  };

  const validateField = (name, show = true) => {
    const message = validators[name](fields[name].value);
    if (show) setFieldError(name, message);
    return message;
  };

  const setBusy = (value) => {
    busy = value;
    form.classList.toggle('is-busy', value);
    if (submitButton) submitButton.disabled = value;
    if (submitLabel) submitLabel.textContent = value ? 'Sending request…' : 'Send test-drive request';
  };

  FIELD_ORDER.forEach((name) => {
    const field = fields[name];

    field.addEventListener('blur', () => {
      if (!touched.has(name) && !field.value) return;
      touched.add(name);
      validateField(name, true);
    });

    const onEdit = () => {
      if (touched.has(name) || submitted) validateField(name, true);
    };
    field.addEventListener('input', onEdit);
    field.addEventListener('change', () => {
      touched.add(name);
      validateField(name, true);
    });
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;

    submitted = true;
    hideAlert();
    refreshMinDate();

    let firstInvalid = null;
    FIELD_ORDER.forEach((name) => {
      touched.add(name);
      const message = validateField(name, true);
      if (message && !firstInvalid) firstInvalid = fields[name];
    });
    if (firstInvalid) {
      firstInvalid.focus();
      return;
    }

    const payload = {
      name: fields.name.value.trim().replace(/\s+/g, ' '),
      email: fields.email.value.trim(),
      phone: fields.phone.value.trim(),
      country: fields.country.value.trim(),
      city: fields.city.value.trim(),
      model: fields.model.value,
      dealership: fields.dealership.value,
      date: fields.date.value,
      company: fields.company ? fields.company.value : ''
    };

    setBusy(true);
    try {
      const response = await fetch('/api/test-drive', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(payload)
      });
      let data = null;
      try {
        data = await response.json();
      } catch {
        data = null;
      }

      if (!response.ok) {
        const serverErrors = data && data.errors ? data.errors : null;
        if (serverErrors) {
          let focusTarget = null;
          Object.entries(serverErrors).forEach(([name, message]) => {
            if (fields[name]) {
              setFieldError(name, message);
              if (!focusTarget) focusTarget = fields[name];
            }
          });
          if (focusTarget) focusTarget.focus();
          else showAlert((data && data.message) || 'Check your details and try again.');
        } else {
          showAlert((data && data.message) || 'We could not save your request. Please try again.');
        }
        return;
      }

      showSuccess(payload);
    } catch {
      showAlert('We could not reach the server. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  });

  function showSuccess(payload) {
    if (!success) return;
    const firstName = payload.name.split(' ')[0];
    if (successTitle) successTitle.textContent = `Thanks, ${firstName}.`;
    if (successText) successText.textContent = `Your ${payload.model} test-drive request is saved.`;
    if (summaryModel) summaryModel.textContent = payload.model;
    if (summaryDate) summaryDate.textContent = formatDate(payload.date);
    form.hidden = true;
    success.hidden = false;
    hideAlert();

    if (successTitle) successTitle.focus({ preventScroll: true });
    success.scrollIntoView({ block: 'nearest', behavior: reduceMotion ? 'auto' : 'smooth' });
  }

  if (resetButton) {
    resetButton.addEventListener('click', () => {
      form.reset();
      touched.clear();
      submitted = false;
      setBusy(false);
      hideAlert();
      FIELD_ORDER.forEach((name) => setFieldError(name, ''));
      refreshMinDate();
      if (success) success.hidden = true;
      form.hidden = false;
      fields.name.focus();
      form.scrollIntoView({ block: 'center', behavior: reduceMotion ? 'auto' : 'smooth' });
    });
  }
}
