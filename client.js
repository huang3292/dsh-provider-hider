/**
 * Provider Hider — browser half (pure frontend, zero writes).
 *
 * This plugin works entirely in the browser by patching window.fetch to
 * filter hidden aggregate providers out of the /api/our-free-model/summary
 * response before dsh-our-free-model's client code ever sees them.
 * No DSH files are touched. Disabling this plugin removes the patch and
 * the model picker instantly returns to its original state.
 */
window.__ModuleLoader__.load({
  id: 'dsh-provider-hider',
  factory: function (require) {
    var module = { exports: {} }
    var React = require('react')
    var h = React.createElement
    var useState = React.useState
    var useEffect = React.useEffect

    var NS = 'settings.providerHider'
    var inject = ['slots', 'locale']

    // ---- hidden-set persistence (sessionStorage only, zero DSH writes) -----

    var STORAGE_KEY = 'dsh-provider-hider:hidden'

    function loadHidden() {
      try {
        var raw = sessionStorage.getItem(STORAGE_KEY)
        return raw ? new Set(JSON.parse(raw)) : new Set()
      } catch (e) {
        return new Set()
      }
    }

    function saveHidden(set) {
      try { sessionStorage.setItem(STORAGE_KEY, JSON.stringify(Array.from(set))) } catch (e) {}
    }

    // ---- shared mutable state (module scope, survives re-renders) ----------

    var hiddenSet = loadHidden()
    var origFetch = null
    var patchInstalled = false
    var changeListeners = []

    function notifyChange() {
      for (var i = 0; i < changeListeners.length; i++) {
        try { changeListeners[i]() } catch (e) {}
      }
    }

    function setHidden(nextSet) {
      hiddenSet = nextSet
      saveHidden(hiddenSet)
      notifyChange()
    }

    // ---- fetch patch (the only interception; installed once) ---------------

    function filterCatalog(catalog) {
      if (!Array.isArray(catalog) || hiddenSet.size === 0) return catalog
      return catalog.filter(function (row) {
        if (!row || row.channel !== 'aggregate') return true
        return !hiddenSet.has(row.providerId)
      })
    }

    function patchFetch() {
      if (patchInstalled) return
      origFetch = window.fetch
      window.fetch = function patchedFetch(input, init) {
        var p = origFetch.apply(window, arguments)
        return p.then(function (res) {
          try {
            var url = typeof input === 'string' ? input : (input && input.url ? input.url : '')
            if (url.indexOf('/api/our-free-model/summary') === -1) return res
            if (hiddenSet.size === 0) return res
            var clone = res.clone()
            return clone.json().then(function (json) {
              if (json && json.data && Array.isArray(json.data.catalog)) {
                json.data.catalog = filterCatalog(json.data.catalog)
              }
              return new Response(JSON.stringify(json), {
                status: res.status,
                statusText: res.statusText,
                headers: res.headers
              })
            }).catch(function () { return res })
          } catch (e) {
            return res
          }
        })
      }
      patchInstalled = true
    }

    function unpatchFetch() {
      if (!patchInstalled) return
      window.fetch = origFetch
      origFetch = null
      patchInstalled = false
    }

    // ---- i18n ---------------------------------------------------------------

    var DICT = {
      zh: {
        nav: '供应商可见性',
        desc: '隐藏的供应商不会出现在模型选择器中。此操作仅在前端生效，不修改任何配置文件。禁用本插件后立即恢复原状。',
        loading: '加载中…',
        empty: '暂无可配置的供应商。请先在「Our Free Model → 聚合渠道」中添加。',
        hidden: '已隐藏',
        visible: '可见',
        hideBtn: '隐藏',
        unhideBtn: '恢复',
        note: '纯前端过滤，API Key 和配置完整保留，不写入任何 DSH 文件。'
      },
      en: {
        nav: 'Provider Visibility',
        desc: 'Hidden providers disappear from the model picker. This is a pure frontend filter — no config files are modified. Disabling this plugin restores everything instantly.',
        loading: 'Loading…',
        empty: 'No providers configured yet. Add some in "Our Free Model → Aggregate" first.',
        hidden: 'Hidden',
        visible: 'Visible',
        hideBtn: 'Hide',
        unhideBtn: 'Restore',
        note: 'Pure frontend filtering. API keys and config stay intact. No DSH files are written.'
      }
    }

    function pick(lang) {
      return lang && lang.indexOf('en') === 0 ? DICT.en : DICT.zh
    }

    // ---- UI panel ------------------------------------------------------------

    function Panel(props) {
      var state = useState({ list: null, error: null })
      var view = state[0]
      var setView = state[1]
      var lang = (typeof document !== 'undefined' && document.documentElement.lang) || 'zh'
      var t = pick(lang)

      // Use the same dynamic base-URI resolution as dsh-our-free-model's own
      // client.js (line 2153): a bare '/api/...' path 404s behind a reverse
      // proxy sub-path deployment.
      var apiBase = '/api/our-free-model'
      try { apiBase = new URL('api/our-free-model', document.baseURI).pathname } catch (e) {}

      function load() {
        // /providers is a read-only GET endpoint returning { registry, configured }.
        // configured is keyed by providerId with each value containing apiKey, baseUrl,
        // models, enabled, etc. This is the exact shape the settings page reads.
        fetch(apiBase + '/providers', { credentials: 'same-origin' })
          .then(function (r) {
            if (!r.ok) throw new Error('HTTP ' + r.status)
            return r.json()
          })
          .then(function (res) {
            var configured = (res && res.configured) || {}
            var ids = Object.keys(configured)
            var list = []
            for (var i = 0; i < ids.length; i++) {
              var id = ids[i]
              var cfg = configured[id] || {}
              list.push({
                id: id,
                keyHint: cfg.keyHint || (cfg.apiKey ? String(cfg.apiKey).slice(-4) : ''),
                isHidden: hiddenSet.has(id)
              })
            }
            setView({ list: list, error: null })
          })
          .catch(function (e) {
            setView({ list: null, error: String(e && e.message ? e.message : e) })
          })
      }

      useEffect(function () {
        patchFetch()
        load()
        changeListeners.push(load)
        return function () {
          var idx = changeListeners.indexOf(load)
          if (idx >= 0) changeListeners.splice(idx, 1)
        }
      }, [])

      function toggle(id, currentlyHidden) {
        var next = new Set(hiddenSet)
        if (currentlyHidden) { next.delete(id) } else { next.add(id) }
        setHidden(next)
      }

      // --- render helpers (flat, no deep nesting) ---

      function renderRow(p) {
        var badgeText = p.isHidden ? t.hidden : t.visible
        var badgeStyle = {
          fontSize: '11px',
          padding: '1px 6px',
          borderRadius: '4px',
          background: p.isHidden ? '#f0f0f0' : '#e6f4ff',
          color: p.isHidden ? '#999' : '#1677ff'
        }
        var nameSpan = h('span', { style: { fontWeight: 500 } }, p.id)
        var hintSpan = p.keyHint ? h('span', { style: { fontSize: '11px', opacity: 0.5 } }, p.keyHint) : null
        var badge = h('span', { style: badgeStyle }, badgeText)
        var left = h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } }, nameSpan, hintSpan, badge)

        var btnText = p.isHidden ? t.unhideBtn : t.hideBtn
        var btnStyle = {
          cursor: 'pointer',
          padding: '4px 12px',
          borderRadius: '4px',
          border: '1px solid #d9d9d9',
          background: p.isHidden ? '#4f46e5' : 'transparent',
          color: p.isHidden ? '#fff' : 'inherit',
          fontSize: '13px'
        }
        var btn = h('button', {
          type: 'button',
          style: btnStyle,
          onClick: function () { toggle(p.id, p.isHidden) }
        }, btnText)

        var rowStyle = {
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '8px 12px',
          borderRadius: '6px',
          border: '1px solid #e0e0e0',
          opacity: p.isHidden ? 0.55 : 1,
          transition: 'opacity 0.2s'
        }
        return h('div', { key: p.id, style: rowStyle }, left, btn)
      }

      if (view.error) {
        return h('div', { style: { padding: '16px', color: '#e53e3e' } }, view.error)
      }
      if (!view.list) {
        return h('div', { style: { padding: '16px', opacity: 0.6 } }, t.loading)
      }
      if (view.list.length === 0) {
        return h('div', { style: { padding: '16px', opacity: 0.6 } }, t.empty)
      }

      var rows = []
      for (var i = 0; i < view.list.length; i++) {
        rows.push(renderRow(view.list[i]))
      }

      var descP = h('p', { style: { margin: 0, fontSize: '13px', opacity: 0.7 } }, t.desc)
      var rowBox = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } }, rows)
      var noteP = h('p', { style: { margin: 0, fontSize: '12px', opacity: 0.5 } }, t.note)

      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '12px' } }, descP, rowBox, noteP)
    }

    // ---- plugin entry ---------------------------------------------------------

    function apply(ctx) {
      // Install the fetch patch immediately so the summary filter is active
      // before the settings page is even opened.
      patchFetch()

      // Remove the patch when this plugin context is disposed (disabled/removed).
      ctx.effect(function () {
        return function () { unpatchFetch() }
      }, 'provider-hider: cleanup')

      ctx.slots.inject('settings.section', function () {
        return ctx.slots.register({
          name: 'settings.section',
          id: 'provider-hider',
          order: 36,
          label: function () {
            var lang = (typeof document !== 'undefined' && document.documentElement.lang) || 'zh'
            return pick(lang).nav
          },
          locale: NS
        }, function (props) {
          return h(Panel, props)
        })
      })
    }

    module.exports.apply = apply
    module.exports.inject = inject
    return module.exports
  }
})
