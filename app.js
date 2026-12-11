import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

/* ---------------------------------------------------------------
   Config. Only the PUBLISHABLE key belongs here. Never put a
   secret / service_role key or database password in this file.
---------------------------------------------------------------- */
const SUPABASE_URL = 'https://atrgdirsvtsmhakkyosf.supabase.co';
const SUPABASE_KEY = 'sb_publishable_CEW7fha6B7InfwRJr2xRoA_kBRGh9wW';
const BUCKET = 'creator-videos';
const MAX_UPLOAD_MB = 50;      // Supabase Free plan limit. Raise on a paid plan (and in supabase-setup.sql).
const PAGE_SIZE = 24;
const TYPE_TO_EXT = { 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov' };
const EXT_TO_TYPE = { mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime' };
const POSTER_CLASSES = ['red', 'blue', 'violet', 'green'];

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

/* ---------------------------------------------------------------
   Small helpers
---------------------------------------------------------------- */
const $ = (s) => document.querySelector(s);

function el(tag, className, text) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text !== undefined) n.textContent = text; // textContent only: titles are user content, never inject as HTML
  return n;
}

function fmtDate(iso) {
  const d = new Date(iso);
  return isNaN(d) ? '' : d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

function setStatus(node, text, type = '') {
  const keep = node.classList.contains('catalogStatus');
  node.textContent = text || '';
  node.className = 'status' + (type ? ' ' + type : '') + (keep ? ' catalogStatus' : '');
  node.hidden = !text;
}

function setLoading(button, on) {
  button.disabled = on;
  button.classList.toggle('loading', on);
}

/* Turn raw Supabase/network errors into messages a person can act on. */
function explain(err) {
  const m = (err && err.message) || String(err);
  const code = err && err.code;
  if (!navigator.onLine || /failed to fetch|networkerror|load failed/i.test(m))
    return 'Network problem. Check your internet connection and try again.';
  if (code === '42P01' || /relation .* does not exist|could not find the table/i.test(m))
    return 'The database tables are not set up yet. Run supabase-setup.sql in the Supabase SQL Editor.';
  if (code === '42703' || /column .* does not exist|could not find the .* column/i.test(m))
    return 'The database is missing a column. Re-run supabase-setup.sql in the Supabase SQL Editor.';
  if (code === '42501' || /row-level security|permission denied|not authorized/i.test(m))
    return 'Permission denied. Your account is not approved to upload, or the database policies have not been installed.';
  if (/exceeded the maximum allowed size|payload too large|\b413\b/i.test(m))
    return 'That file is larger than your Supabase plan allows (' + MAX_UPLOAD_MB + ' MB limit configured).';
  if (/mime type|not supported/i.test(m)) return 'That file type is not allowed. Use MP4, WebM or MOV.';
  return m;
}

function explainAuth(err) {
  const code = err && err.code;
  const status = err && err.status;
  if (code === 'invalid_credentials' || /invalid login credentials/i.test(err.message))
    return 'Wrong email or password. If you just registered, confirm your email first.';
  if (code === 'email_not_confirmed' || /email not confirmed/i.test(err.message))
    return 'Please confirm your email first. Open the link we sent (check spam), then sign in.';
  if (code === 'over_email_send_rate_limit' || code === 'over_request_rate_limit' || status === 429)
    return 'Too many attempts or emails right now. Wait a few minutes and try again.';
  if (code === 'user_already_exists') return 'An account with this email already exists. Try signing in.';
  if (code === 'weak_password') return err.message;
  if (code === 'email_address_invalid') return 'That email address is not valid.';
  if (code === 'signup_disabled') return 'New sign-ups are currently disabled.';
  return explain(err);
}

/* ---------------------------------------------------------------
   Catalogue (videos loaded from Supabase)
---------------------------------------------------------------- */
const grid = $('#grid');
const searchInput = $('#search');
const genreButtons = [...document.querySelectorAll('.filters [data-genre]')];
const catalogStatus = $('#catalogStatus');
const emptyMsg = $('#empty');
const loadMoreBtn = $('#loadMore');

let videos = [];
let hasMore = false;
let genre = 'All';
let requestId = 0;

function posterClass(id) {
  let h = 0;
  for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return POSTER_CLASSES[h % POSTER_CLASSES.length];
}

function buildCard(v) {
  const card = el('article', 'card');
  const btn = el('button', 'posterBtn');
  btn.type = 'button';
  btn.setAttribute('aria-label', 'Play ' + v.title);
  const poster = el('div', 'poster ' + posterClass(v.id));
  poster.append(
    el('small', null, 'AO UPLOAD • ' + fmtDate(v.created_at)),
    el('b', null, v.title),
    el('i', null, (v.genre || 'Video').toUpperCase()),
    el('span', 'play', '▶')
  );
  btn.append(poster);
  btn.addEventListener('click', () => openPlayer(v));
  const channel = el('a', 'creatorChannelLink', 'View creator channel →');
  channel.href = 'creator.html?id=' + encodeURIComponent(v.user_id);
  card.append(btn, el('h3', null, v.title), el('p', null, [v.genre, fmtDate(v.created_at)].filter(Boolean).join(' · ')), channel);
  return card;
}

function showSkeletons() {
  grid.replaceChildren(...Array.from({ length: 8 }, () => {
    const s = el('div', 'card skeleton');
    s.setAttribute('aria-hidden', 'true');
    s.append(el('div', 'poster'), el('div', 'skLine'), el('div', 'skLine short'));
    return s;
  }));
}

function renderCatalogue() {
  grid.replaceChildren(...videos.map(buildCard));
  loadMoreBtn.hidden = !hasMore;
  if (!videos.length) {
    const filtering = genre !== 'All' || searchInput.value.trim();
    emptyMsg.textContent = filtering
      ? 'No videos match your search. Try another title or genre.'
      : 'No videos have been published yet. Approved creators can upload from Creator Studio.';
    emptyMsg.hidden = false;
  } else {
    emptyMsg.hidden = true;
  }
}

function showCatalogError(err) {
  catalogStatus.replaceChildren();
  catalogStatus.className = 'status error catalogStatus';
  catalogStatus.append(el('span', null, 'Could not load videos. ' + explain(err) + ' '));
  const retry = el('button', 'ghost retry', 'Try again');
  retry.type = 'button';
  retry.addEventListener('click', () => loadCatalogue(!videos.length));
  catalogStatus.append(retry);
  catalogStatus.hidden = false;
}

async function loadCatalogue(reset = true) {
  const ticket = ++requestId; // ignore out-of-date responses (fast typing, filter clicks)
  const from = reset ? 0 : videos.length;
  emptyMsg.hidden = true;
  catalogStatus.hidden = true;

  if (reset) {
    videos = [];
    hasMore = false;
    loadMoreBtn.hidden = true;
    showSkeletons();
    setStatus(catalogStatus, 'Loading videos…', 'busy');
    catalogStatus.classList.add('catalogStatus');
  } else {
    setLoading(loadMoreBtn, true);
  }

  try {
    let q = supabase.from('videos')
      .select('id,title,video_url,user_id,created_at,genre')
      .order('created_at', { ascending: false })
      .range(from, from + PAGE_SIZE - 1);
    if (genre !== 'All') q = q.eq('genre', genre);
    const term = searchInput.value.trim();
    if (term) q = q.ilike('title', '%' + term.replace(/[\\%_]/g, '\\$&') + '%');

    const { data, error } = await q;
    if (ticket !== requestId) return;
    if (error) throw error;

    videos = reset ? data : videos.concat(data);
    hasMore = data.length === PAGE_SIZE;
    catalogStatus.hidden = true;
    renderCatalogue();
  } catch (err) {
    if (ticket !== requestId) return;
    if (reset) grid.replaceChildren();
    showCatalogError(err);
  } finally {
    if (ticket === requestId) setLoading(loadMoreBtn, false);
  }
}

let searchTimer;
searchInput.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => loadCatalogue(true), 300);
});
genreButtons.forEach((b) => b.addEventListener('click', () => {
  genre = b.dataset.genre;
  genreButtons.forEach((x) => x.classList.toggle('selected', x === b));
  loadCatalogue(true);
}));
loadMoreBtn.addEventListener('click', () => loadCatalogue(false));

/* ---------------------------------------------------------------
   Video player
---------------------------------------------------------------- */
const player = $('#player');
const pVideo = $('#playerVideo');
const pTitle = $('#playerTitle');
const pMeta = $('#playerMeta');
const pLoading = $('#playerLoading');
const pError = $('#playerError');
pVideo.addEventListener('contextmenu', (e) => e.preventDefault());

function openPlayer(v) {
  pTitle.textContent = v.title;
  pMeta.textContent = [v.genre, 'Uploaded ' + fmtDate(v.created_at)].filter(Boolean).join(' · ');
  pError.hidden = true;
  pLoading.hidden = false;
  pVideo.src = v.video_url;
  if (player.showModal) player.showModal(); else player.setAttribute('open', '');
  const p = pVideo.play();
  if (p && p.catch) p.catch(() => {}); // autoplay may be blocked; the controls still work
}

pVideo.addEventListener('loadeddata', () => { pLoading.hidden = true; });
pVideo.addEventListener('playing', () => { pLoading.hidden = true; });
pVideo.addEventListener('waiting', () => { if (pVideo.getAttribute('src')) pLoading.hidden = false; });
pVideo.addEventListener('error', () => {
  if (!pVideo.getAttribute('src')) return; // fired by our own cleanup
  pLoading.hidden = true;
  pError.textContent = 'This video could not be played. The file may have been removed, or your browser may not support its format (MOV files sometimes need Safari). Try MP4 or WebM.';
  pError.hidden = false;
});
player.addEventListener('close', () => {
  pVideo.pause();
  pVideo.removeAttribute('src');
  pVideo.load();
});
player.addEventListener('click', (e) => { if (e.target === player) player.close(); }); // click on the backdrop

/* ---------------------------------------------------------------
   Creator Studio: auth, creator check, upload
---------------------------------------------------------------- */
const studio = $('#studio');
const authPanel = $('#authPanel');
const studioPanel = $('#studioPanel');
const authForm = $('#authForm');
const authMessage = $('#authMessage');
const uploadForm = $('#uploadForm');
const notCreator = $('#notCreator');
const uploadStatus = $('#uploadStatus');
const profileEditor = $('#profileEditor');
const profileNameInput = $('#creatorDisplayName');
const profileBioInput = $('#creatorBioInput');
const profileStatus = $('#profileStatus');
const saveProfileBtn = $('#saveCreatorProfile');
const uploadBtn = $('#uploadBtn');
const signInBtn = $('#signIn');
const signUpBtn = $('#signUp');
const loginBtn = $('#loginBtn');
const emailInput = $('#email');
const passwordInput = $('#password');

$('#maxMb').textContent = MAX_UPLOAD_MB;
$('#year').textContent = new Date().getFullYear();

async function isCreator(user) {
  const legacy = await supabase.from('creators').select('user_id').eq('user_id', user.id).maybeSingle();
  if (legacy.error) throw legacy.error;
  if (legacy.data) return true;
  const application = await supabase.from('creator_applications').select('status').eq('user_id', user.id).maybeSingle();
  if (application.error) throw application.error;
  return application.data?.status === 'approved';
}

let sessionTicket = 0;
async function refreshSession() {
  const ticket = ++sessionTicket;
  const { data: { session } } = await supabase.auth.getSession();
  if (ticket !== sessionTicket) return;
  const user = session ? session.user : null;
  loginBtn.textContent = user ? 'Account' : 'Log in';
  authPanel.hidden = !!user;
  studioPanel.hidden = !user;
  if (!user) { const adminLink = $('#adminLink'); if (adminLink) adminLink.hidden = true; return; }

  $('#userEmail').textContent = user.email || 'Signed in';
  const adminCheck = await supabase.from('admin_users').select('user_id').eq('user_id', user.id).maybeSingle();
  const adminLink = $('#adminLink');
  if (adminLink) adminLink.hidden = !adminCheck.data;
  uploadForm.hidden = true;
  notCreator.hidden = true;
  setStatus(authMessage, 'Checking creator access…', 'busy');
  try {
    const ok = await isCreator(user);
    if (ticket !== sessionTicket) return;
    uploadForm.hidden = !ok;
    notCreator.hidden = ok;
    profileEditor.hidden = !ok;
    if (ok) {
      const { data: profile, error: profileError } = await supabase.from('creator_applications')
        .select('display_name,bio').eq('user_id', user.id).maybeSingle();
      if (profileError) throw profileError;
      if (profile) {
        profileNameInput.value = profile.display_name || '';
        profileBioInput.value = profile.bio || '';
      }
    }
    setStatus(authMessage, '');
  } catch (err) {
    if (ticket !== sessionTicket) return;
    notCreator.hidden = false;
    setStatus(authMessage, 'Could not check creator access. ' + explain(err), 'error');
  }
}

function openStudio() {
  setStatus(authMessage, '');
  setStatus(uploadStatus, '');
  if (!studio.open) { if (studio.showModal) studio.showModal(); else studio.setAttribute('open', ''); }
  refreshSession();
}
$('#creatorBtn').addEventListener('click', openStudio);
$('#creatorBtn2').addEventListener('click', openStudio);
loginBtn.addEventListener('click', openStudio);

function authBusy(on, which) {
  signInBtn.disabled = on;
  signUpBtn.disabled = on;
  (which === 'up' ? signUpBtn : signInBtn).classList.toggle('loading', on);
}

authForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = emailInput.value.trim();
  const password = passwordInput.value;
  if (!email || !emailInput.checkValidity()) return setStatus(authMessage, 'Enter a valid email address.', 'error');
  if (!password) return setStatus(authMessage, 'Enter your password.', 'error');
  authBusy(true, 'in');
  setStatus(authMessage, 'Signing in…', 'busy');
  try {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;
    passwordInput.value = '';
    setStatus(authMessage, 'Signed in successfully.', 'success');
    await refreshSession();
  } catch (err) {
    setStatus(authMessage, explainAuth(err), 'error');
  } finally {
    authBusy(false, 'in');
  }
});

signUpBtn.addEventListener('click', async () => {
  const email = emailInput.value.trim();
  const password = passwordInput.value;
  if (!email || !emailInput.checkValidity()) return setStatus(authMessage, 'Enter a valid email address.', 'error');
  if (password.length < 8) return setStatus(authMessage, 'Choose a password with at least 8 characters.', 'error');
  authBusy(true, 'up');
  setStatus(authMessage, 'Creating account…', 'busy');
  try {
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: { emailRedirectTo: location.origin + location.pathname }
    });
    if (error) throw error;
    // With "Confirm email" on, Supabase hides whether an address is already registered:
    // it returns a user with no identities instead of an error.
    if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      setStatus(authMessage, 'An account with this email already exists. Try signing in instead.', 'error');
    } else if (data.session) {
      passwordInput.value = '';
      setStatus(authMessage, 'Account created. Welcome!', 'success');
      await refreshSession();
    } else {
      setStatus(authMessage, 'Account created. We sent a confirmation link to ' + email + '. Open it (check spam too), then come back and sign in.', 'success');
    }
  } catch (err) {
    setStatus(authMessage, explainAuth(err), 'error');
  } finally {
    authBusy(false, 'up');
  }
});

saveProfileBtn.addEventListener('click', async () => {
  const display_name = profileNameInput.value.trim();
  const bio = profileBioInput.value.trim();
  if (!display_name) return setStatus(profileStatus, 'Enter a creator name.', 'error');
  setLoading(saveProfileBtn, true);
  setStatus(profileStatus, 'Saving profile…', 'busy');
  try {
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError || !user) throw new Error('Please sign in again.');
    const { error } = await supabase.from('creator_applications')
      .update({ display_name, bio }).eq('user_id', user.id).eq('status', 'approved');
    if (error) throw error;
    setStatus(profileStatus, 'Your creator profile has been updated.', 'success');
  } catch (err) {
    setStatus(profileStatus, 'Could not save profile: ' + explain(err), 'error');
  } finally {
    setLoading(saveProfileBtn, false);
  }
});

$('#signOut').addEventListener('click', async () => {
  const { error } = await supabase.auth.signOut();
  if (error) return setStatus(authMessage, explainAuth(error), 'error');
  setStatus(authMessage, 'Signed out.', 'success');
  await refreshSession();
});

uploadBtn.addEventListener('click', async () => {
  const titleInput = $('#videoTitle');
  const fileInput = $('#videoFile');
  const title = titleInput.value.trim();
  const file = fileInput.files[0];
  const genreValue = $('#videoGenre').value || null;

  if (!title) return setStatus(uploadStatus, 'Please enter a video title.', 'error');
  if (!file) return setStatus(uploadStatus, 'Choose a video file first.', 'error');
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  const type = TYPE_TO_EXT[file.type] ? file.type : EXT_TO_TYPE[ext];
  if (!type) return setStatus(uploadStatus, 'Unsupported format. Use MP4, WebM or MOV.', 'error');
  if (file.size > MAX_UPLOAD_MB * 1024 * 1024)
    return setStatus(uploadStatus, 'File is larger than ' + MAX_UPLOAD_MB + ' MB.', 'error');

  setLoading(uploadBtn, true);
  setStatus(uploadStatus, 'Checking your account…', 'busy');
  let path = null;
  try {
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError || !user) throw new Error('Please sign in again.');
    if (!(await isCreator(user))) throw new Error('Your account is not approved to upload.');

    // 1) Upload the file into this creator's own folder
    path = user.id + '/' + crypto.randomUUID() + '.' + TYPE_TO_EXT[type];
    setStatus(uploadStatus, 'Uploading… keep this page open.', 'busy');
    const { error: upError } = await supabase.storage.from(BUCKET).upload(path, file, { contentType: type, upsert: false });
    if (upError) { path = null; throw upError; }

    // 2) Save the record in the videos table
    setStatus(uploadStatus, 'Saving to the catalogue…', 'busy');
    const { data: pub } = supabase.storage.from(BUCKET).getPublicUrl(path);
    const { error: dbError } = await supabase.from('videos').insert({
      title,
      video_url: pub.publicUrl,
      user_id: user.id,
      genre: genreValue
    });
    if (dbError) {
      // Don't leave an orphaned file behind that nobody can see in the catalogue.
      await supabase.storage.from(BUCKET).remove([path]);
      path = null;
      throw new Error('The file uploaded but could not be saved to the catalogue (' + explain(dbError) + ') The file was removed, so you can try again.');
    }

    titleInput.value = '';
    fileInput.value = '';
    $('#videoGenre').value = '';
    setStatus(uploadStatus, 'Published! "' + title + '" is now in the catalogue.', 'success');
    loadCatalogue(true);
  } catch (err) {
    setStatus(uploadStatus, 'Upload failed: ' + explain(err), 'error');
  } finally {
    setLoading(uploadBtn, false);
  }
});

studio.addEventListener('close', () => { setStatus(authMessage, ''); setStatus(uploadStatus, ''); });

// Don't await other Supabase calls directly inside this callback; defer them.
supabase.auth.onAuthStateChange(() => { setTimeout(refreshSession, 0); });


/* ---------------------------------------------------------------
   Membership requests: manual, guardian-supervised review only.
---------------------------------------------------------------- */
const membershipSubmit = $('#membershipSubmit');
const membershipStatus = $('#membershipStatus');
const membershipReference = $('#membershipReference');
const membershipPlan = $('#membershipPlan');
const myMembershipRequests = $('#myMembershipRequests');
const membershipSignInHint = $('#membershipSignInHint');

function membershipPlanName(plan) {
  return ({ supporter_2: 'Supporter · ₹2/month', premium_5: 'Premium Supporter · ₹5/month', creator_support_10: 'Creator Support · ₹10/month' })[plan] || plan;
}
async function loadMyMembershipRequests() {
  if (!myMembershipRequests) return;
  const { data: { session }, error: sessionError } = await supabase.auth.getSession();
  const user = session?.user || null;
  if (sessionError || !user) {
    myMembershipRequests.textContent = 'Sign in to view your requests.';
    if (membershipSignInHint) membershipSignInHint.textContent = 'Sign in using Account to submit and view membership requests. Ask the site administrator for payment instructions before sending any money. A parent or guardian must supervise payment verification.';
    if (membershipSubmit) membershipSubmit.disabled = true;
    return;
  }
  if (membershipSignInHint) membershipSignInHint.textContent = 'You are signed in. Ask the site administrator for payment instructions before sending any money. A parent or guardian must supervise payment verification.';
  if (membershipSubmit) membershipSubmit.disabled = false;
  const { data, error } = await supabase.from('membership_requests')
    .select('id,plan,payment_reference,status,submitted_at,reviewed_at')
    .order('submitted_at', { ascending: false }).limit(10);
  if (error) { myMembershipRequests.textContent = 'Could not load requests: ' + explain(error); return; }
  myMembershipRequests.replaceChildren();
  if (!data.length) { myMembershipRequests.textContent = 'No membership requests yet.'; return; }
  data.forEach(item => {
    const row = el('div', 'membershipRequestRow');
    row.append(el('strong', null, membershipPlanName(item.plan)));
    row.append(el('span', null, 'Status: ' + item.status.toUpperCase()));
    row.append(el('small', null, 'Reference: ' + item.payment_reference + ' · ' + fmtDate(item.submitted_at)));
    myMembershipRequests.append(row);
  });
}
if (membershipSubmit) membershipSubmit.addEventListener('click', async () => {
  const reference = membershipReference.value.trim();
  if (reference.length < 4) return setStatus(membershipStatus, 'Enter a valid payment reference after following the administrator’s payment instructions.', 'error');
  setLoading(membershipSubmit, true);
  setStatus(membershipStatus, 'Submitting request…', 'busy');
  try {
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError || !user) throw new Error('Please sign in first using the Log in button.');
    const { error } = await supabase.from('membership_requests').insert({
      user_id: user.id, plan: membershipPlan.value, payment_reference: reference, status: 'pending'
    });
    if (error) throw error;
    membershipReference.value = '';
    setStatus(membershipStatus, 'Request submitted. It remains pending until the payment is independently checked by the administrator and guardian.', 'success');
    await loadMyMembershipRequests();
  } catch (err) {
    setStatus(membershipStatus, 'Could not submit request: ' + explain(err), 'error');
  } finally { setLoading(membershipSubmit, false); }
});

/* ---------------------------------------------------------------
   Start
---------------------------------------------------------------- */
// Expired / invalid confirmation links come back as #error_description=...
const hashParams = new URLSearchParams(location.hash.replace(/^#/, ''));
if (hashParams.get('error_description')) {
  const msg = hashParams.get('error_description');
  history.replaceState(null, '', location.pathname + location.search);
  openStudio();
  setStatus(authMessage, msg + '. Sign in, or create the account again to get a fresh link.', 'error');
}

loadCatalogue(true);
refreshSession();
loadMyMembershipRequests();
supabase.auth.onAuthStateChange(() => { setTimeout(loadMyMembershipRequests, 0); });
