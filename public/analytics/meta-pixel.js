(function (f, b) {
  var script = b.currentScript;
  var id = script && script.dataset ? script.dataset.pixelId : '';
  if (!id || f.fbq) return;
  var n = (f.fbq = function () {
    if (n.callMethod) n.callMethod.apply(n, arguments);
    else n.queue.push(arguments);
  });
  if (!f._fbq) f._fbq = n;
  n.push = n;
  n.loaded = true;
  n.version = '2.0';
  n.queue = [];
  var t = b.createElement('script');
  t.async = true;
  t.src = 'https://connect.facebook.net/en_US/fbevents.js';
  var s = b.getElementsByTagName('script')[0];
  s.parentNode.insertBefore(t, s);
  f.fbq('init', id);
  f.fbq('track', 'PageView');
})(window, document);
