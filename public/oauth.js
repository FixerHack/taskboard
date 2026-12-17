// Повернення з входу Google: передає результат вкладці TaskBoard через BroadcastChannel
// (window.opener після сторінок Google може бути недоступний) і закривається.
(function () {
  var params = new URLSearchParams(location.hash.slice(1) || location.search.slice(1));
  history.replaceState(null, '', location.pathname);
  var msg = {
    type: 'taskboard-oauth',
    state: params.get('state'),
    accessToken: params.get('access_token'),
    expiresIn: Number(params.get('expires_in') || 0),
    scope: params.get('scope'),
    error: params.get('error'),
  };
  try {
    var ch = new BroadcastChannel('taskboard-oauth');
    ch.postMessage(msg);
    ch.close();
  } catch {
    document.getElementById('msg').textContent = 'Браузер не підтримує вхід у спливаючому вікні.';
    return;
  }
  document.getElementById('msg').textContent = msg.error
    ? 'Вхід не вдався: ' + msg.error + '. Можна закрити це вікно.'
    : 'Готово. Можна закрити це вікно.';
  setTimeout(function () {
    window.close();
  }, 300);
})();
