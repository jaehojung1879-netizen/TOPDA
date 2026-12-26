/*
 * 톺다 — 지도 어댑터 (kmap.js)
 * Kakao 지도 우선, 실패 시 Leaflet(OSM) 자동 폴백. 원형 마커 + 팝업 + 범례만 지원하는
 * 얇은 공용 레이어로, 전세가율(jeonse-ratio)·상가 임대(commercial-rent) 지도가 함께 쓴다.
 * (맞춤 찾기 지도는 addLabel 로 가격을 적는다. 실거래 지도는 클러스터러가 필요해 페이지 자체 구현을 유지)
 *
 * 배포 시 deploy 워크플로가 __KAKAO_JS_KEY__ 를 secrets.KAKAO_JAVASCRIPT_KEY 로 치환한다.
 * 치환 전(로컬·PR)이나 SDK 로딩 실패(도메인 미등록 등) 시 Leaflet으로 내려간다.
 */
(function (root) {
  'use strict';
  var KAKAO_KEY = '__KAKAO_JS_KEY__';
  var keyValid = !/^__.*__$/.test(KAKAO_KEY) && KAKAO_KEY.length >= 16;
  var sdkState = 'idle';   // idle | loading | ready | failed
  var waiters = [];

  function warnFallback(reason) {
    if (root.console && console.warn) {
      console.warn('[톺다 지도] Kakao 지도 사용 불가(' + reason + ') — developers.kakao.com > 내 애플리케이션 > '
        + '플랫폼 > Web에 ' + location.origin + ' 등록 여부와 JavaScript 키(REST 키 아님)인지 확인하세요. '
        + 'Leaflet 지도로 대체합니다.');
    }
  }

  function loadSdk(cb) {
    if (root.kakao && root.kakao.maps && sdkState === 'ready') { cb(true); return; }
    waiters.push(cb);
    if (sdkState === 'loading') return;
    sdkState = 'loading';
    var settled = false;
    function settle(ok, reason) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      sdkState = ok ? 'ready' : 'failed';
      if (!ok) warnFallback(reason);
      waiters.splice(0).forEach(function (w) { w(ok); });
    }
    // 스크립트는 로드됐지만 kakao.maps.load() 콜백이 영영 안 오는 경우(도메인 미등록 시
    // 카카오 SDK가 예외를 던지지 않고 조용히 멈추는 사례가 있다) 화면이 빈 채로 굳는다.
    // 일정 시간 내 초기화가 안 되면 강제로 Leaflet 폴백을 태운다.
    var timer = setTimeout(function () { settle(false, 'SDK 초기화 지연 6초 초과'); }, 6000);
    var s = document.createElement('script');
    s.src = 'https://dapi.kakao.com/v2/maps/sdk.js?appkey=' + KAKAO_KEY + '&autoload=false';
    s.onload = function () {
      try {
        kakao.maps.load(function () { settle(true); });
      } catch (e) {
        settle(false, 'SDK 실행 오류: ' + e.message);
      }
    };
    s.onerror = function () { settle(false, 'SDK 스크립트 로딩 실패'); };
    document.head.appendChild(s);
  }

  // SVG 원형 마커 이미지 (Kakao)
  function circleImage(color, r) {
    var d = r * 2;
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + d + '" height="' + d + '">' +
      '<circle cx="' + r + '" cy="' + r + '" r="' + (r - 1) + '" fill="' + color + '" stroke="#fff" stroke-width="1.5"/></svg>';
    return new kakao.maps.MarkerImage('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg),
      new kakao.maps.Size(d, d), { offset: new kakao.maps.Point(r, r) });
  }

  // 글자 표식. 두 엔진이 같은 DOM 을 쓴다(모양은 화면 CSS 의 .kmap-label).
  function labelNode(o) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'kmap-label ' + (o.className || '');
    b.textContent = o.text || '';
    b.title = o.title || '';
    b.setAttribute('aria-label', o.title || o.text || '');
    b.addEventListener('click', function (e) { e.stopPropagation(); o.onClick(); });
    return b;
  }

  function kakaoAdapter(el, opts) {
    var map = new kakao.maps.Map(el, {
      center: new kakao.maps.LatLng(opts.center[0], opts.center[1]),
      level: opts.level || 12,
    });
    map.addControl(new kakao.maps.ZoomControl(), kakao.maps.ControlPosition.RIGHT);
    var info = new kakao.maps.InfoWindow({ removable: true, zIndex: 3 });
    var markers = [];
    return {
      engine: 'kakao',
      clear: function () { markers.forEach(function (m) { m.setMap(null); }); markers = []; info.close(); },
      addCircle: function (lat, lng, o) {
        var m = new kakao.maps.Marker({
          map: map, position: new kakao.maps.LatLng(lat, lng),
          image: circleImage(o.fillColor || '#2563eb', o.radius || 9), title: o.title || '',
        });
        if (o.popupHtml) {
          kakao.maps.event.addListener(m, 'click', function () {
            info.setContent('<div style="padding:8px 10px;font-size:0.82rem;line-height:1.6;max-width:220px;">' + o.popupHtml + '</div>');
            info.open(map, m);
          });
        }
        markers.push(m);
      },
      addLabel: function (lat, lng, o) {
        var m = new kakao.maps.CustomOverlay({
          map: map, position: new kakao.maps.LatLng(lat, lng), content: labelNode(o),
          clickable: true, xAnchor: 0.5, yAnchor: o.dot ? 0.5 : 1, zIndex: o.z || 1,
        });
        markers.push(m);
      },
      bounds: function () {
        var b = map.getBounds(), sw = b.getSouthWest(), ne = b.getNorthEast();
        return { s: sw.getLat(), w: sw.getLng(), n: ne.getLat(), e: ne.getLng() };
      },
      onMove: function (cb) { kakao.maps.event.addListener(map, 'idle', cb); },
      fitBounds: function (pts) {
        if (!pts.length) return;
        var b = new kakao.maps.LatLngBounds();
        pts.forEach(function (p) { b.extend(new kakao.maps.LatLng(p[0], p[1])); });
        map.setBounds(b);
      },
      // 묶음을 눌렀을 때. 확대 단계가 성겨 맞춰도 그대로면 한 단계 더 들어간다.
      zoomInto: function (pts, lat, lng) {
        var before = map.getLevel();
        this.fitBounds(pts);
        if (map.getLevel() >= before) { map.setLevel(Math.max(1, before - 1)); map.setCenter(new kakao.maps.LatLng(lat, lng)); }
      },
      // 단일 위치 재중심(팝업 지도 등에서 재사용). level 미지정 시 근접 확대.
      setCenter: function (lat, lng, level) { map.setCenter(new kakao.maps.LatLng(lat, lng)); map.setLevel(level || 3); },
      // 숨겨졌다 다시 보이는 컨테이너(모달 등)에서 타일이 깨지지 않도록 재배치.
      relayout: function () { try { map.relayout(); } catch (e) {} },
      setLegend: setLegendFactory(el),
    };
  }

  function leafletAdapter(el, opts) {
    if (typeof L === 'undefined') return null;   // Leaflet도 없으면 지도 없이 동작
    var map = L.map(el, { scrollWheelZoom: false }).setView(opts.center, opts.zoom || 7);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 18, attribution: '&copy; OpenStreetMap',
    }).addTo(map);
    var layer = L.layerGroup().addTo(map);
    return {
      engine: 'leaflet',
      clear: function () { layer.clearLayers(); },
      addCircle: function (lat, lng, o) {
        var m = L.circleMarker([lat, lng], {
          radius: o.radius || 9, color: '#fff', weight: 1.5,
          fillColor: o.fillColor || '#2563eb', fillOpacity: 0.9,
        }).addTo(layer);
        if (o.popupHtml) m.bindPopup(o.popupHtml);
      },
      addLabel: function (lat, lng, o) {
        L.marker([lat, lng], { icon: L.divIcon({ className: 'kmap-label-anchor' + (o.dot ? ' is-dot' : ''), html: '', iconSize: [0, 0] }), zIndexOffset: (o.z || 1) * 100, keyboard: false })
          .addTo(layer).getElement().appendChild(labelNode(o));
      },
      bounds: function () {
        var b = map.getBounds();
        return { s: b.getSouth(), w: b.getWest(), n: b.getNorth(), e: b.getEast() };
      },
      onMove: function (cb) { map.on('moveend', cb); },
      fitBounds: function (pts) {
        if (pts.length) { try { map.fitBounds(pts, { padding: [40, 40], maxZoom: opts.maxZoom || 11 }); } catch (e) {} }
      },
      zoomInto: function (pts, lat, lng) {
        var before = map.getZoom(), b = L.latLngBounds(pts), z = Math.min(map.getBoundsZoom(b, false, L.point(80, 80)), opts.maxZoom || 11);
        if (z > before) map.setView(b.getCenter(), z); else map.setView([lat, lng], before + 1);
      },
      setCenter: function (lat, lng, zoom) { map.setView([lat, lng], zoom || 16); },
      relayout: function () { try { map.invalidateSize(); } catch (e) {} },
      setLegend: setLegendFactory(el),
    };
  }

  // 범례: 엔진 무관 HTML 오버레이 (지도 컨테이너 우하단)
  function setLegendFactory(el) {
    return function (html) {
      var box = el.querySelector('.kmap-legend');
      if (!box) {
        box = document.createElement('div');
        box.className = 'kmap-legend';
        box.style.cssText = 'position:absolute;right:10px;bottom:10px;z-index:1000;background:rgba(255,255,255,0.94);'
          + 'border:1px solid #e5e7eb;border-radius:10px;padding:8px 10px;font-size:0.72rem;line-height:1.7;box-shadow:0 1px 4px rgba(0,0,0,0.08);';
        if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
        el.appendChild(box);
      }
      box.innerHTML = html;
    };
  }

  // 진입점: Kakao 시도 → 실패 시 Leaflet → 그것도 없으면 onReady(null)
  function init(elId, opts, onReady) {
    var el = document.getElementById(elId);
    if (!el) { onReady(null); return; }
    if (keyValid) {
      loadSdk(function (ok) {
        if (ok) { onReady(kakaoAdapter(el, opts)); }
        else { onReady(leafletAdapter(el, opts)); }
      });
    } else {
      onReady(leafletAdapter(el, opts));
    }
  }

  root.TopdaKMap = { init: init };
})(typeof self !== 'undefined' ? self : this);
