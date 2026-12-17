// Classic script shared by extension modules and the isolated content world.
// Never inject language preferences or UI strings into the page's MAIN world.
(() => {
  const strings = {
    toggle: ["Toggle interception and URL gate", "开启/关闭全局拦截与门禁"],
    actionTitle: ["EventGuard · Event listener controls", "EventGuard 事件监听管理"],
    languageError: ["Could not save language", "语言保存失败"],
    optionsTitle: ["EventGuard · Rules and URLs", "EventGuard · 规则与 URL 设置"],
    optionsHeading: ["EventGuard settings", "EventGuard 设置中心"],
    optionsIntro: ["Set defaults and exact URL policies, including LAN addresses and ports.", "配置全局事件监听默认规则与精确 URL 记忆策略（支持 192.168.x.x 局域网与端口）"],
    saved: ["Saved", "已保存"],
    rules: ["Event rules", "事件规则配置"],
    urls: ["Saved URLs", "已记录 URL 管理"],
    blurTitle: ["Blur scope", "blur 事件拦截范围"],
    blurHint: ["Limit blocking to the window and document to keep form validation working.", "保护表单输入框正常失焦校验，仅拦截切屏导致的窗口失焦。"],
    windowOnly: ["Window / document only (recommended)", "仅拦截 window / document（推荐）"],
    allElements: ["All elements, including inputs", "拦截全部元素（含输入框）"],
    fallback: ["Unlisted events", "未配置事件的默认动作"],
    fallbackHint: ["Choose what happens when a page registers an event not listed below.", "当网页注册下方规则表中未列出的事件时采取的策略。"],
    askHighlight: ["Ask and highlight (recommended)", "弹窗提醒 + 红框标记（推荐）"],
    allowDefault: ["Allow by default", "默认放行"],
    silent: ["Block silently", "默认静默拦截"],
    spoof: ["Spoof visibility", "可见性状态伪装"],
    spoofHint: ["When blocking tab switches, report document.hidden=false, visibilityState='visible' and hasFocus()=true.", "拦截切屏事件时同步伪装 document.hidden=false、visibilityState='visible' 与 hasFocus()=true。"],
    remember: ["Remember URLs by default", "门禁页默认勾选「记住此 URL」"],
    rememberHint: ["Turn this off to default to a temporary choice for the current tab.", "取消勾选后每次在门禁页都默认仅对当前标签页本次访问生效。"],
    ruleSearch: ["Search events and descriptions…", "搜索事件名或风险说明（如 blur、copy、键盘）…"],
    all: ["All", "全部"],
    blockDefault: ["Block by default", "默认拦截"],
    askDefault: ["Ask", "弹窗询问"],
    customName: ["Custom event, e.g. pointerlockchange", "添加自定义事件名（如 pointerlockchange）"],
    addRule: ["Add rule", "添加规则"],
    reset: ["Reset defaults", "恢复默认"],
    newUrl: ["Exact URL, e.g. http://192.168.1.10:8080/admin?tab=1", "手动预添加精确 URL（如 http://192.168.1.10:8080/admin?tab=1 或 file:///Users/.../test.html）"],
    intercept: ["Intercept", "开启拦截"],
    bypass: ["Bypass", "直接放行"],
    addUrl: ["Add URL", "添加 URL"],
    urlSearch: ["Filter URLs by host, port or path…", "筛选已记录 URL（如 192.168、8080、login）…"],
    intercepting: ["Intercepting", "拦截中"],
    bypassed: ["Bypassed", "已放行"],
    readFailed: ["Could not load settings", "无法读取设置"],
    updated: ["Rules updated", "规则已更新"],
    unconfirmed: ["Save not confirmed", "未收到保存确认"],
    saveFailed: ["Could not save: ", "保存失败："],
    refreshSettings: ["Saved. Reload settings: ", "已保存，请刷新设置页："],
    noRules: ["No matching event rules", "没有匹配的事件规则"],
    block: ["Block", "拦截"],
    allow: ["Allow", "放行"],
    ask: ["Ask", "询问"],
    noUrls: ["No matching URLs. Remember one at the gate or add it above.", "暂无已记录的精确 URL（访问新页面在门禁页勾选记住，或在上方手动添加）。"],
    lan: ["LAN", "局域网"],
    file: ["Local file", "本地文件"],
    removeOverride: ["Remove this event override", "移除此事件覆写"],
    removedOverride: ["Event override removed", "已移除单事件覆写"],
    savedIntercept: ["Saved. Reload open pages to cover existing listeners.", "已保存，请刷新已打开的网页以接管原有监听"],
    savedBypass: ["Bypass saved", "已保存放行策略"],
    remove: ["Delete", "删除"],
    removedUrl: ["URL deleted", "已删除 URL 记录"],
    added: ["Added event rule: ", "已添加事件规则: "],
    restored: ["Defaults restored", "已恢复默认规则"],
    enterUrl: ["Enter a full URL starting with http://, https:// or file://", "请输入以 http://、https:// 或 file:// 开头的完整 URL"],
    savedUrl: ["URL policy saved. Reload open pages.", "已保存网址策略，请刷新已打开的网页"],
    gateTitle: ["EventGuard · Before you visit", "EventGuard · 访问前风险门禁"],
    gateHeading: ["EventGuard URL gate", "EventGuard 访问门禁"],
    gateSubtitle: ["Choose whether to intercept event listeners for this exact URL.", "页面任何脚本尚未加载，请决定是否对此精确 URL 启用事件监听拦截"],
    paused: ["Paused", "已暂挂加载"],
    destination: ["Destination URL", "即将访问的完整 URL"],
    lanAddress: ["LAN address", "局域网地址"],
    blockedExamples: ["Blocked by default", "开启拦截后默认阻断"],
    otherEvents: ["Events set to Ask", "其他敏感事件"],
    gateHint: ["These listeners wait for your decision. A red outline marks the target when visible.", "先暂扣触发，在目标元素绘制红框并弹出风险提示窗由你逐项决定。"],
    rememberUrl: ["Remember this URL, including port, path and query. Edit or remove it in settings.", "记住此精确 URL 的选择（保留端口、路径与查询参数；之后可在设置页随时修改或删除）"],
    enterIntercept: ["Intercept and enter", "开启拦截并进入"],
    enterBypass: ["Bypass and enter", "直接放行进入"],
    back: ["← Back", "← 返回上一页"],
    openSettings: ["Rules and URLs", "打开规则与 URL 设置"],
    parseError: ["Cannot parse this URL. Go back and try again.", "无法解析目标 URL，请返回上一页重试。"],
    policyFailed: ["Could not save the URL policy", "保存拦截策略失败"],
    failed: ["Action failed: ", "操作失败："],
    masterOn: ["Gate and interception on", "全局门禁与事件拦截已开启"],
    masterOff: ["Protection off", "未开启全局防护"],
    currentUrl: ["Current URL", "当前精确 URL"],
    inactive: ["Inactive", "未介入"],
    readingTab: ["Reading current tab…", "正在读取当前标签页…"],
    blocked: ["Blocked", "已拦截"],
    pending: ["Pending", "待确认"],
    logs: ["Blocked activity", "实时拦截记录（仅拦截项）"],
    logHint: ["Select an entry to see its code", "点击任意条目查看被拦截的代码片段"],
    top10: ["Top 10", "前 10 条"],
    top20: ["Top 20", "前 20 条"],
    top50: ["Top 50", "前 50 条"],
    settings: ["Rules and URLs →", "事件规则与 URL 设置 →"],
    notPage: ["Not a web page", "非网页标签页"],
    internal: ["Browser page", "浏览器内部页"],
    off: ["Off", "已关闭"],
    reload: ["Reload needed", "待刷新"],
    reloadAction: ["Reload to cover existing listeners", "刷新页面，接管原有监听"],
    bypassAction: ["Save bypass for this URL", "记住并放行此 URL（即时生效）"],
    interceptAction: ["Save interception and reload", "记住并拦截此 URL，刷新页面"],
    noLogs: ["No blocked activity yet", "暂无被拦截的记录"],
    trigger: ["Fired", "触发"],
    register: ["Added", "注册"],
    loadingCode: ["Loading callback source…", "正在提取原始回调代码…"],
    anonymous: ["(anonymous)", "(匿名函数)"],
    truncated: ["… truncated · {n} characters total", "… 已截断，共 {n} 字符"],
    unreadable: ["Cannot read source", "无法读取源码片段"],
    expired: ["Log expired or cleared", "该拦截记录已过期或已被清理"],
    functionError: ["Cannot read function source", "无法读取函数源码"],
    handlerError: ["Cannot read handleEvent source", "无法读取 handleEvent 源码"],
    released: ["Callback reference unavailable", "回调引用已被回收或不可读取"],
    missing: ["No callback source", "无可用回调源码"],
    timeout: ["Source request timed out", "读取源码超时"],
    frameError: ["Cannot read source from this iframe", "无法跨框架读取该子 iframe 的源码片段"],
    retry: ["Could not save. Retry or choose Just once. ", "规则保存失败，请重试或选「仅本次」。"],
    functionLabel: ["Function: ", "函数："],
    boundHint: ["This callback uses .bind(). Check the source line above to find the original function.", "提示：此回调由 .bind() 生成，可按上方调用来源行号定位原函数。"],
    limit: ["Maximum entries", "最多展示条数"],
    collapse: ["Collapse", "收起"],
    expand: ["Toggle blocked activity or pending requests", "点击展开/收起实时拦截记录或待确认队列"],
    shortBlock: ["Block", "拦"],
    shortAllow: ["Allow", "放"],
    shortAsk: ["Ask", "待"],
    prompt: ["EventGuard request", "EventGuard 监听提醒"],
    prev: ["Previous", "上一条"],
    next: ["Next", "下一条"],
    bindings: ["bindings", "次绑定"],
    targets: ["targets", "个元素"],
    target: ["Target", "目标元素"],
    method: ["Method", "绑定方式"],
    property: ["property", "属性"],
    source: ["Source", "调用来源"],
    iframe: ["Source iframe", "来源 iframe"],
    child: ["Subframe", "子框架"],
    invisible: ["This target is hidden or not mounted. It cannot be highlighted.", "目标元素当前不可见或尚未挂载到可视区域（无法绘制红框）。"],
    locate: ["Highlight target", "红框定位目标元素"],
    once: ["Just once", "仅本次"],
    urlScope: ["Save for URL", "本 URL 记住"],
    globalScope: ["Save globally", "全局记住"],
    blockListener: ["Block listener", "拦截监听"],
    allowListener: ["Allow listener", "放行监听"],
    blockAll: ["Block all", "全部拦截"],
    allowAll: ["Allow all", "全部放行"],
    allowed: ["Allowed", "已放行"],
    custom: ["Custom event", "自定义事件"],
    customRisk: ["Check the target and source before allowing this listener.", "请结合目标元素和来源确认是否放行此监听。"],
    invalidMessage: ["Invalid message", "无效消息"],
    invalidTarget: ["Invalid target URL", "无效的目标网址"],
    invalidMode: ["Invalid mode", "无效模式"],
    noTab: ["Cannot determine current tab", "无法确定当前标签页"],
    invalidUrl: ["Invalid URL", "无效网址"],
    unknownMessage: ["Unknown message type", "未知消息类型"],
    rollbackRules: ["Could not restore browser rules after save failed. Reload the extension", "保存失败且无法恢复浏览器规则，请重新加载扩展"],
    rollbackSettings: ["Could not restore settings. Reload the extension", "无法恢复原配置，请重新加载扩展"],
  };

  const defaultLanguage = globalThis.chrome?.i18n?.getUILanguage().startsWith('zh') ? 'zh' : 'en';
  let language = defaultLanguage;
  const t = (key) => strings[key][language === 'en' ? 0 : 1];

  // Subscribe before reading, so a slow initial read cannot undo a newer choice.
  async function watch(render) {
    let changed = false;
    function apply(value) {
      language = value === 'zh' || value === 'en' ? value : defaultLanguage;
      render(language);
    }
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes.uiLanguage) return;
      changed = true;
      apply(changes.uiLanguage.newValue);
    });
    const saved = await chrome.storage.local.get('uiLanguage').catch(() => ({}));
    if (!changed) apply(saved.uiLanguage);
  }

  // Only translate extension diagnostics, never source text, URLs or event names.
  function diagnostic(message) {
    for (const key of ['invalidMessage', 'invalidTarget', 'invalidMode', 'noTab', 'invalidUrl',
      'unknownMessage', 'rollbackRules', 'rollbackSettings']) {
      const prefix = strings[key][0];
      if (message === prefix || message?.startsWith(prefix + ':')) {
        return t(key) + message.slice(prefix.length);
      }
    }
    return message;
  }

  function snippetCode(snippet) {
    const key = snippet.sourceError;
    if (!key) return snippet.code || '';
    return '// ' + t(Object.hasOwn(strings, key) ? key : 'unreadable');
  }

  globalThis.__EventGuardI18n = {
    t, watch, diagnostic, snippetCode,
    get language() { return language; },
  };
})();
