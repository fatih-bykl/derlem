"use strict";
(() => {
  const CFG = window.DERLEM_CONFIG || {};
  const SPOTIFY_SCOPES = "playlist-read-private playlist-read-collaborative user-library-read";
  const YT_SCOPE = "https://www.googleapis.com/auth/youtube";
  const LIKED_ID = "__liked__";

  const $ = (id) => document.getElementById(id);
  const redirectUri = () =>
    CFG.redirectUri || location.origin + location.pathname.replace(/index\.html$/, "");

  // ---------- storage (her erişim korumalı) ----------
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
    del(k) { try { localStorage.removeItem(k); } catch {} },
  };

  // ---------- durum ----------
  const state = {
    playlists: [],          // {id, name, owner, image, total}
    tracks: new Map(),      // playlistId -> [track]
    selected: new Set(),
  };

  const setStatus = (msg, isError = false, el = $("app").hidden ? $("welcome-status") : $("status")) => {
    el.textContent = msg || "";
    el.classList.toggle("error", !!isError);
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // ---------- PKCE ----------
  const b64url = (buf) =>
    btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const randomString = (n = 64) => b64url(crypto.getRandomValues(new Uint8Array(n))).slice(0, n);
  const sha256 = (s) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));

  async function spotifyLogin() {
    const verifier = randomString(64);
    const st = randomString(16);
    store.set("derlem.pkce", { verifier, state: st });
    const params = new URLSearchParams({
      response_type: "code",
      client_id: CFG.spotifyClientId,
      scope: SPOTIFY_SCOPES,
      redirect_uri: redirectUri(),
      code_challenge_method: "S256",
      code_challenge: b64url(await sha256(verifier)),
      state: st,
    });
    location.assign("https://accounts.spotify.com/authorize?" + params);
  }

  async function tokenRequest(body) {
    const res = await fetch("https://accounts.spotify.com/api/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: CFG.spotifyClientId, ...body }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error_description || data.error || "Token alınamadı");
    const prev = store.get("derlem.token") || {};
    const tok = {
      access: data.access_token,
      refresh: data.refresh_token || prev.refresh,
      expires: Date.now() + (data.expires_in - 60) * 1000,
    };
    store.set("derlem.token", tok);
    return tok;
  }

  async function handleRedirect() {
    const q = new URLSearchParams(location.search);
    if (!q.has("code") && !q.has("error")) return;
    history.replaceState(null, "", location.pathname);
    if (q.get("error")) throw new Error("Spotify girişi iptal edildi.");
    const pkce = store.get("derlem.pkce");
    store.del("derlem.pkce");
    if (!pkce || pkce.state !== q.get("state")) throw new Error("Giriş doğrulanamadı, tekrar deneyin.");
    await tokenRequest({
      grant_type: "authorization_code",
      code: q.get("code"),
      redirect_uri: redirectUri(),
      code_verifier: pkce.verifier,
    });
  }

  async function accessToken() {
    let tok = store.get("derlem.token");
    if (!tok) return null;
    if (Date.now() > tok.expires) {
      if (!tok.refresh) return null;
      tok = await tokenRequest({ grant_type: "refresh_token", refresh_token: tok.refresh });
    }
    return tok.access;
  }

  async function sp(pathOrUrl) {
    const url = pathOrUrl.startsWith("http") ? pathOrUrl : "https://api.spotify.com/v1" + pathOrUrl;
    for (let attempt = 0; attempt < 5; attempt++) {
      const token = await accessToken();
      if (!token) throw Object.assign(new Error("Oturum süresi doldu."), { auth: true });
      const res = await fetch(url, { headers: { Authorization: "Bearer " + token } });
      if (res.status === 429) {
        await sleep((Number(res.headers.get("Retry-After")) || 2) * 1000);
        continue;
      }
      if (res.status === 401) {
        const tok = store.get("derlem.token");
        if (tok) { tok.expires = 0; store.set("derlem.token", tok); }
        continue;
      }
      if (!res.ok) throw Object.assign(new Error("Spotify hatası " + res.status), { status: res.status });
      return res.json();
    }
    throw new Error("Spotify isteği tekrar tekrar başarısız oldu.");
  }

  async function* paginate(firstUrl) {
    let url = firstUrl;
    while (url) {
      const page = await sp(url);
      yield* page.items || [];
      url = page.next;
    }
  }

  // ---------- veri ----------
  async function loadPlaylists() {
    setStatus("Listeler yükleniyor…");
    const me = await sp("/me");
    const display = me.display_name || me.id;
    $("user-name").textContent = display;
    $("user-initial").textContent = (display || "?").trim().charAt(0).toLocaleUpperCase("tr");

    const liked = await sp("/me/tracks?limit=1");
    const lists = [{ id: LIKED_ID, name: "Beğenilen Şarkılar", owner: me.display_name || me.id, image: null, total: liked.total }];
    for await (const p of paginate("/me/playlists?limit=50")) {
      if (!p) continue;
      lists.push({
        id: p.id,
        name: p.name,
        owner: p.owner?.display_name || p.owner?.id || "",
        image: p.images?.[p.images.length - 1]?.url || p.images?.[0]?.url || null,
        total: (p.items || p.tracks)?.total ?? 0,
      });
    }
    state.playlists = lists;
    renderPlaylists();
    setStatus(`${lists.length} liste bulundu.`);
  }

  function normalizeTrack(t, i) {
    return {
      position: i + 1,
      title: t.name,
      artists: (t.artists || []).map((a) => a.name),
      album: t.album?.name || "",
      duration_ms: t.duration_ms || 0,
      isrc: t.external_ids?.isrc || "",
      spotify_url: t.external_urls?.spotify || "",
    };
  }

  async function loadTracks(pl) {
    if (state.tracks.has(pl.id)) return state.tracks.get(pl.id);
    const out = [];
    const collect = async (url) => {
      for await (const it of paginate(url)) {
        const t = it?.track || it?.item;
        if (t && t.type !== "episode" && t.name) out.push(normalizeTrack(t, out.length));
      }
    };
    if (pl.id === LIKED_ID) {
      await collect("/me/tracks?limit=50");
    } else {
      // Yeni uç nokta /items, eskisi /tracks — hangisi çalışıyorsa.
      try {
        await collect(`/playlists/${pl.id}/items?limit=100`);
      } catch (e) {
        if (e.status !== 404 || out.length) throw e;
        await collect(`/playlists/${pl.id}/tracks?limit=100`);
      }
    }
    state.tracks.set(pl.id, out);
    return out;
  }

  // ---------- dışa aktarma ----------
  const ytSearchUrl = (t) =>
    "https://www.youtube.com/results?search_query=" + encodeURIComponent(`${t.artists.join(" ")} ${t.title}`);

  function download(name, text, type) {
    const blob = new Blob([text], { type });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  async function gatherSelected() {
    const chosen = state.playlists.filter((p) => state.selected.has(p.id));
    const result = [];
    for (let i = 0; i < chosen.length; i++) {
      const p = chosen[i];
      setStatus(`Şarkılar okunuyor (${i + 1}/${chosen.length}): ${p.name}`);
      try {
        result.push({ ...p, tracks: await loadTracks(p) });
      } catch (e) {
        if (e.auth) throw e;
        result.push({ ...p, tracks: [], error: e.message });
      }
    }
    return result;
  }

  const stamp = () => new Date().toISOString().slice(0, 10);

  async function exportJson() {
    await withBusy(async () => {
      const data = await gatherSelected();
      const payload = {
        exported_at: new Date().toISOString(),
        source: "spotify",
        playlists: data.map(({ image, ...p }) => p),
      };
      download(`derlem-${stamp()}.json`, JSON.stringify(payload, null, 2), "application/json");
      finishExport(data);
    });
  }

  async function exportCsv() {
    await withBusy(async () => {
      const data = await gatherSelected();
      const esc = (v) => {
        const s = String(v ?? "");
        return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      const rows = [["playlist", "position", "title", "artists", "album", "duration_ms", "isrc", "spotify_url", "youtube_search_url"]];
      for (const p of data)
        for (const t of p.tracks)
          rows.push([p.name, t.position, t.title, t.artists.join(", "), t.album, t.duration_ms, t.isrc, t.spotify_url, ytSearchUrl(t)]);
      // BOM: Excel'in Türkçe karakterleri doğru göstermesi için
      download(`derlem-${stamp()}.csv`, "﻿" + rows.map((r) => r.map(esc).join(",")).join("\r\n"), "text/csv");
      finishExport(data);
    });
  }

  function finishExport(data) {
    const total = data.reduce((n, p) => n + p.tracks.length, 0);
    const failed = data.filter((p) => p.error);
    setStatus(
      `${data.length} liste, ${total} şarkı dışa aktarıldı.` +
        (failed.length ? ` Okunamayan: ${failed.map((p) => p.name).join(", ")}` : ""),
      failed.length > 0
    );
  }

  let busy = false;
  async function withBusy(fn) {
    if (busy) return;
    busy = true;
    updateToolbar();
    try { await fn(); }
    catch (e) { onError(e); }
    finally { busy = false; updateToolbar(); }
  }

  // ---------- YouTube ----------
  let ytToken = null;
  let gisLoaded = null;

  function loadGis() {
    gisLoaded ??= new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "https://accounts.google.com/gsi/client";
      s.onload = resolve;
      s.onerror = () => reject(new Error("Google oturum kütüphanesi yüklenemedi."));
      document.head.append(s);
    });
    return gisLoaded;
  }

  async function youtubeToken() {
    if (ytToken && Date.now() < ytToken.expires) return ytToken.access;
    await loadGis();
    return new Promise((resolve, reject) => {
      const client = google.accounts.oauth2.initTokenClient({
        client_id: CFG.googleClientId,
        scope: YT_SCOPE,
        callback: (r) => {
          if (r.error) return reject(new Error("Google girişi başarısız: " + r.error));
          ytToken = { access: r.access_token, expires: Date.now() + (r.expires_in - 60) * 1000 };
          resolve(ytToken.access);
        },
        error_callback: (e) => reject(new Error("Google girişi kapatıldı" + (e?.type ? ` (${e.type})` : "") + ".")),
      });
      client.requestAccessToken();
    });
  }

  async function yt(path, opts = {}) {
    const token = await youtubeToken();
    const res = await fetch("https://www.googleapis.com/youtube/v3" + path, {
      ...opts,
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json", ...(opts.headers || {}) },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const reason = data.error?.errors?.[0]?.reason || "";
      const err = new Error(data.error?.message || "YouTube hatası " + res.status);
      err.quota = /quota|rateLimitExceeded/i.test(reason);
      throw err;
    }
    return data;
  }

  const trackKey = (t) => `${t.position}|${t.artists.join(",")}|${t.title}`;

  async function transferToYouTube(pl, tracks, progressEl, onTrack) {
    const key = "derlem.yt." + pl.id;
    const job = store.get(key) || { playlistId: null, done: {} };

    if (!job.playlistId) {
      setStatus("YouTube'da liste oluşturuluyor…", false, progressEl);
      const created = await yt("/playlists?part=snippet,status", {
        method: "POST",
        body: JSON.stringify({
          snippet: { title: pl.name, description: "Spotify'dan Derlem ile aktarıldı." },
          status: { privacyStatus: "private" },
        }),
      });
      job.playlistId = created.id;
      store.set(key, job);
    }

    let added = 0, missing = 0;
    for (const t of tracks) {
      const k = trackKey(t);
      if (k in job.done) { onTrack(t, job.done[k]); continue; }
      setStatus(`Aranıyor (${Object.keys(job.done).length + 1}/${tracks.length}): ${t.artists[0] || ""} – ${t.title}`, false, progressEl);
      try {
        const q = new URLSearchParams({
          part: "snippet", type: "video", maxResults: "1", videoCategoryId: "10",
          q: `${t.artists.join(" ")} ${t.title}`,
        });
        const found = await yt("/search?" + q);
        const videoId = found.items?.[0]?.id?.videoId || null;
        if (videoId) {
          await yt("/playlistItems?part=snippet", {
            method: "POST",
            body: JSON.stringify({
              snippet: { playlistId: job.playlistId, resourceId: { kind: "youtube#video", videoId } },
            }),
          });
          added++;
        } else missing++;
        job.done[k] = videoId;
        store.set(key, job);
        onTrack(t, videoId);
      } catch (e) {
        if (e.quota) {
          setStatus(
            `YouTube günlük API kotası doldu. ${Object.keys(job.done).length}/${tracks.length} şarkı işlendi. ` +
              "İlerleme kaydedildi; yarın aynı düğmeyle kaldığı yerden devam edebilirsiniz.",
            true, progressEl
          );
          return job;
        }
        throw e;
      }
    }
    setStatus(
      `Tamamlandı. Bu oturumda ${added} şarkı eklendi${missing ? `, ${missing} şarkı bulunamadı` : ""}.`,
      false, progressEl
    );
    return job;
  }

  // ---------- arayüz ----------
  function renderPlaylists() {
    const ul = $("playlists");
    ul.replaceChildren();
    for (const p of state.playlists) {
      const li = document.createElement("li");

      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.className = "pick";
      cb.checked = state.selected.has(p.id);
      cb.setAttribute("aria-label", p.name + " seç");
      cb.addEventListener("change", () => {
        cb.checked ? state.selected.add(p.id) : state.selected.delete(p.id);
        updateToolbar();
      });

      let cover;
      if (p.image) {
        cover = document.createElement("img");
        cover.src = p.image;
        cover.alt = "";
        cover.loading = "lazy";
        cover.className = "cover";
      } else {
        cover = document.createElement("div");
        cover.className = p.id === LIKED_ID ? "cover liked" : "cover";
        if (p.id === LIKED_ID) cover.innerHTML = '<svg aria-hidden="true"><use href="#i-heart"/></svg>';
      }

      const meta = document.createElement("div");
      meta.className = "meta-pl";
      const strong = document.createElement("strong");
      strong.textContent = p.name;
      const sub = document.createElement("span");
      sub.textContent = `${p.total} şarkı · ${p.owner}`;
      meta.append(strong, sub);

      const btn = document.createElement("button");
      btn.className = "btn btn-ghost open-btn";
      btn.type = "button";
      btn.textContent = "Aç";
      btn.addEventListener("click", () => openDetail(p));

      li.append(cb, cover, meta, btn);
      ul.append(li);
    }
    updateToolbar();
  }

  function updateToolbar() {
    const n = state.selected.size;
    $("count").textContent = n ? `${n} liste seçili` : "";
    $("export-json").disabled = $("export-csv").disabled = !n || busy;
    const all = $("select-all");
    all.checked = n > 0 && n === state.playlists.length;
    all.indeterminate = n > 0 && n < state.playlists.length;
  }

  async function openDetail(pl) {
    const dlg = $("detail");
    const list = $("detail-tracks");
    const actions = $("detail-actions");
    const prog = $("detail-progress");
    $("detail-title").textContent = pl.name;
    list.replaceChildren();
    actions.replaceChildren();
    setStatus("Şarkılar yükleniyor…", false, prog);
    dlg.showModal();

    let tracks;
    try { tracks = await loadTracks(pl); }
    catch (e) { setStatus(e.message, true, prog); if (e.auth) onError(e); return; }

    const rows = new Map();
    for (const t of tracks) {
      const li = document.createElement("li");
      const title = document.createElement("span");
      title.textContent = t.title + " ";
      const artist = document.createElement("span");
      artist.className = "artist";
      artist.textContent = "— " + t.artists.join(", ");
      const link = document.createElement("a");
      link.href = ytSearchUrl(t);
      link.target = "_blank";
      link.rel = "noopener";
      link.textContent = "YouTube'da ara";
      li.append(title, artist, link);
      list.append(li);
      rows.set(trackKey(t), li);
    }

    const markTrack = (t, videoId) => {
      const li = rows.get(trackKey(t));
      if (!li || li.querySelector(".yt-ok, .yt-miss")) return;
      const tag = document.createElement(videoId ? "a" : "span");
      tag.className = videoId ? "yt-ok" : "yt-miss";
      tag.textContent = videoId ? "✓ eklendi" : "bulunamadı";
      if (videoId) { tag.href = "https://www.youtube.com/watch?v=" + videoId; tag.target = "_blank"; tag.rel = "noopener"; }
      li.append(tag);
    };

    const job = store.get("derlem.yt." + pl.id);
    if (job) for (const t of tracks) if (trackKey(t) in job.done) markTrack(t, job.done[trackKey(t)]);

    if (CFG.googleClientId) {
      const doneCount = job ? Object.keys(job.done).length : 0;
      const b = document.createElement("button");
      b.className = "btn yt-btn";
      b.type = "button";
      b.textContent = doneCount && doneCount < tracks.length ? `YouTube'a aktarmaya devam et (${doneCount}/${tracks.length})` : "YouTube'a aktar";
      b.disabled = !tracks.length || doneCount >= tracks.length;
      b.addEventListener("click", async () => {
        b.disabled = true;
        try {
          const j = await transferToYouTube(pl, tracks, prog, markTrack);
          if (j?.playlistId) {
            const open = document.createElement("a");
            open.className = "btn btn-ghost";
            open.href = "https://www.youtube.com/playlist?list=" + j.playlistId;
            open.target = "_blank";
            open.rel = "noopener";
            open.textContent = "YouTube listesini aç";
            actions.querySelector("a.btn-ghost")?.remove();
            actions.append(open);
          }
        } catch (e) {
          setStatus(e.message, true, prog);
        } finally {
          const left = tracks.length - Object.keys(store.get("derlem.yt." + pl.id)?.done || {}).length;
          b.disabled = left <= 0;
        }
      });
      actions.append(b);
      if (job?.playlistId) {
        const open = document.createElement("a");
        open.className = "btn btn-ghost";
        open.href = "https://www.youtube.com/playlist?list=" + job.playlistId;
        open.target = "_blank";
        open.rel = "noopener";
        open.textContent = "YouTube listesini aç";
        actions.append(open);
      }
    }
    setStatus(
      `${tracks.length} şarkı.` + (CFG.googleClientId ? " YouTube'a aktarma, hesabınızda özel (private) bir liste oluşturur." : ""),
      false, prog
    );
  }

  function onError(e) {
    console.error(e);
    if (e.auth) {
      store.del("derlem.token");
      showView("welcome");
      setStatus("");
      return;
    }
    setStatus(e.message || String(e), true);
  }

  function showView(name) {
    $("welcome").hidden = name !== "welcome";
    $("app").hidden = name !== "app";
    $("user").hidden = name !== "app";
    $("login-top").hidden = name === "app";
  }

  // ---------- başlangıç ----------
  async function init() {
    document.querySelectorAll(".js-login").forEach((b) =>
      b.addEventListener("click", () => {
        if (!CFG.spotifyClientId) return;
        spotifyLogin().catch(onError);
      })
    );
    $("logout").addEventListener("click", () => {
      store.del("derlem.token");
      state.playlists = []; state.tracks.clear(); state.selected.clear();
      showView("welcome");
    });
    $("select-all").addEventListener("change", (ev) => {
      state.selected = ev.target.checked ? new Set(state.playlists.map((p) => p.id)) : new Set();
      renderPlaylists();
    });
    $("export-json").addEventListener("click", exportJson);
    $("export-csv").addEventListener("click", exportCsv);
    $("detail").addEventListener("click", (ev) => {
      if (ev.target.matches("[data-close]") || ev.target === $("detail")) $("detail").close();
    });

    if (!CFG.spotifyClientId) {
      $("config-missing").hidden = false;
      return;
    }

    try {
      await handleRedirect();
    } catch (e) {
      showView("welcome");
      setStatus(e.message, true);
      return;
    }

    if (!store.get("derlem.token")) return showView("welcome");
    showView("app");
    try { await loadPlaylists(); } catch (e) { onError(e); }
  }

  init();
})();
