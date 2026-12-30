import Foundation
import UIKit
import WebKit

struct MarcoWebMediaRule: Codable {
  let hosts: [String]
  let include: [String]
  let exclude: [String]
  let playControls: [String]

  func matches(host: String) -> Bool {
    hosts.contains { pattern in
      host == pattern || host.hasSuffix(".\(pattern)") ||
        (!pattern.contains(".") && host.split(separator: ".").contains { $0.contains(pattern) })
    }
  }

  func excludes(_ address: String) -> Bool {
    exclude.contains { pattern in
      if address.contains(pattern) { return true }
      let bare = pattern.replacingOccurrences(of: #"\\."#, with: "", options: .regularExpression)
      guard bare.components(separatedBy: ".*").count <= 2,
            bare.replacingOccurrences(of: ".*", with: "").rangeOfCharacter(from: CharacterSet(charactersIn: "()*+?{}")) == nil else { return false }
      return address.range(of: pattern, options: [.regularExpression, .caseInsensitive]) != nil
    }
  }
}

@MainActor
final class MarcoWebMediaProbe: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
  private var webView: WKWebView?
  private var browser: UINavigationController?
  private var timer: Task<Void, Never>?
  private var finish: (([String: String]?) -> Void)?
  private let adHosts: [String]
  private let rules: [MarcoWebMediaRule]

  nonisolated static func publicAddress(_ url: URL?) -> URL? {
    guard let url, let scheme = url.scheme?.lowercased(), ["http", "https"].contains(scheme),
          let host = url.host?.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: ".")),
          host.contains("."), !host.contains(":"), !host.hasSuffix(".local"), !host.hasSuffix(".localhost"),
          url.user == nil, url.password == nil, url.absoluteString.utf8.count <= 16_384 else { return nil }
    let ipv4 = host.split(separator: ".").compactMap { UInt8($0) }
    if ipv4.count == 4 || host.allSatisfy({ $0.isNumber || $0 == "." }) {
      guard ipv4.count == 4, ipv4[0] > 0, ipv4[0] < 224, ![10, 127].contains(ipv4[0]),
            !(ipv4[0] == 169 && ipv4[1] == 254), !(ipv4[0] == 192 && ipv4[1] == 168),
            !(ipv4[0] == 172 && (16...31).contains(ipv4[1])) else { return nil }
    }
    return url
  }

  init(address: URL, milliseconds: Int, adHosts: [String] = [], rules: [MarcoWebMediaRule] = [],
       headers: [String: String] = [:], detect: Bool = false, interactive: Bool = false,
       finish: @escaping ([String: String]?) -> Void) {
    self.adHosts = adHosts
    self.rules = rules
    super.init()
    self.finish = finish
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .nonPersistent()
    configuration.allowsInlineMediaPlayback = true
    configuration.mediaTypesRequiringUserActionForPlayback = .all
    // A separate content world exposes only a candidate URL and keeps the native handler out of page JavaScript.
    let world = WKContentWorld.world(name: "MarcoWebMedia")
    let encoded = (try? JSONEncoder().encode(rules)).flatMap { String(data: $0, encoding: .utf8) } ?? "[]"
    let encodedAds = (try? JSONEncoder().encode(adHosts)).flatMap { String(data: $0, encoding: .utf8) } ?? "[]"
    configuration.userContentController.add(self, contentWorld: world, name: "mediaCandidate")
    configuration.userContentController.addUserScript(WKUserScript(
      source: "const marcoPlaybackRules = \(encoded), marcoAdHosts = \(encodedAds), marcoDetectPlayer = \(detect), marcoInteractive = \(interactive);\n" + Self.observeMedia,
      injectionTime: .atDocumentStart, forMainFrameOnly: false, in: world
    ))
    let view = WKWebView(frame: CGRect(x: 0, y: 0, width: 480, height: 270), configuration: configuration)
    self.webView = view
    view.navigationDelegate = self
    view.isUserInteractionEnabled = interactive
    view.accessibilityElementsHidden = !interactive
    if interactive {
      presentBrowser(view, address: address)
    } else {
      Self.activeWindow?.insertSubview(view, at: 0)
    }
    var request = URLRequest(url: address)
    for (header, value) in headers {
      switch header.lowercased() {
      case "user-agent": view.customUserAgent = value
      case "referer", "origin": request.setValue(value, forHTTPHeaderField: header)
      default: break
      }
    }
    view.load(request)
    timer = Task { [weak self] in
      if interactive && self?.browser == nil { self?.complete(nil); return }
      try? await Task.sleep(nanoseconds: UInt64(milliseconds) * 1_000_000)
      if !Task.isCancelled { self?.complete(nil) }
    }
  }

  func stop() { complete(nil) }

  private static var activeWindow: UIWindow? {
    UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
      .filter { $0.activationState == .foregroundActive }.flatMap(\.windows).first(where: \.isKeyWindow)
  }

  private func presentBrowser(_ webView: WKWebView, address: URL) {
    guard var presenter = Self.activeWindow?.rootViewController else { return }
    while let presented = presenter.presentedViewController, !presented.isBeingDismissed { presenter = presented }
    let screen = UIViewController()
    screen.title = address.host
    screen.view = webView
    screen.navigationItem.rightBarButtonItem = UIBarButtonItem(
      title: "关闭", primaryAction: UIAction { [weak self] _ in self?.stop() }
    )
    let browser = UINavigationController(rootViewController: screen)
    browser.modalPresentationStyle = .fullScreen
    self.browser = browser
    presenter.present(browser, animated: true)
  }

  private func isExcluded(_ url: URL) -> Bool {
    guard let host = url.host?.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: ".")) else { return false }
    if isAdHost(host) { return true }
    let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems
    let embedded = items?.first(where: { $0.name == "url" })?.value ?? items?.first(where: { $0.name == "v" })?.value
    let embeddedHost = embedded.flatMap { Self.publicAddress(URL(string: $0))?.host?.lowercased() }
    let rule = rules.first { rule in rule.matches(host: host) || embeddedHost.map { rule.matches(host: $0) } == true }
    return rule?.excludes(url.absoluteString) == true
  }

  private func isAdHost(_ host: String) -> Bool {
    adHosts.contains { host == $0 || host.hasSuffix(".\($0)") }
  }

  private func complete(_ result: [String: String]?) {
    guard let finish else { return }
    self.finish = nil
    timer?.cancel()
    timer = nil
    webView?.navigationDelegate = nil
    webView?.configuration.userContentController.removeScriptMessageHandler(
      forName: "mediaCandidate", contentWorld: .world(name: "MarcoWebMedia")
    )
    webView?.stopLoading()
    if browser == nil { webView?.removeFromSuperview() }
    webView = nil
    if let browser, browser.presentingViewController != nil {
      self.browser = nil
      browser.dismiss(animated: true) { finish(result) }
    } else {
      self.browser = nil
      finish(result)
    }
  }

  func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
    guard let frame = action.targetFrame else { return .cancel }
    if let address = Self.publicAddress(action.request.url) {
      if let host = address.host?.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: ".")), isAdHost(host) { return .cancel }
      if frame.isMainFrame { browser?.topViewController?.title = address.host }
      return .allow
    }
    if !frame.isMainFrame, action.request.url?.absoluteString == "about:blank",
       Self.publicAddress(action.sourceFrame.request.url ?? webView.url) != nil { return .allow }
    return .cancel
  }

  func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse) async -> WKNavigationResponsePolicy {
    guard let url = Self.publicAddress(response.response.url) else {
      return !response.isForMainFrame && response.response.url?.absoluteString == "about:blank" ? .allow : .cancel
    }
    if let mime = response.response.mimeType?.lowercased(),
       mime.hasPrefix("video/") || mime.contains("mpegurl") || mime == "application/dash+xml" {
      if browser != nil { return .allow }
      if !isExcluded(url) { complete(["url": url.absoluteString, "verifiedMedia": "1"]) }
      return .cancel
    }
    return .allow
  }

  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    guard message.name == "mediaCandidate", let payload = message.body as? [String: Any],
          let value = payload["url"] as? String, value.utf8.count <= 16_384,
          let candidate = Self.publicAddress(URL(string: value)), !isExcluded(candidate),
          let origin = Self.publicAddress(message.frameInfo.request.url) ?? Self.publicAddress(webView?.url) else { return }
    var result = ["url": candidate.absoluteString, "referer": origin.absoluteString]
    if payload["verified"] as? Bool == true { result["verifiedMedia"] = "1" }
    complete(result)
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { complete(nil) }

  private static let observeMedia = #"""
    (() => {
      const media = /\.(?:m3u8|mpd|mp4|m4v|mov|mkv|webm)(?:$|\/)/i;
      const seen = new Set();
      const followed = new Set();
      let interacted = !marcoInteractive;
      const controls = new Set(['vjs-big-play-button', 'dplayer-play-icon', 'plyr__control--overlaid', 'art-icon-play', 'jw-icon-playback']);
      const embeddedAddress = url => {
        try {
          const target = new URL(url.searchParams.get('url') ?? url.searchParams.get('v'));
          if (['http:', 'https:'].includes(target.protocol)) return target;
        } catch {}
      };
      const ruleFor = url => {
        const hosts = [url.hostname, embeddedAddress(url)?.hostname].filter(Boolean).map(host => host.replace(/\.$/, ''));
        return marcoPlaybackRules.find(rule => rule.hosts.some(pattern => hosts.some(host =>
          host === pattern || host.endsWith('.' + pattern) ||
          (!pattern.includes('.') && host.split('.').some(label => label.includes(pattern))))));
      };
      const matches = (value, pattern) => {
        if (value.includes(pattern)) return true;
        const bare = pattern.replace(/\\./g, '');
        if ((bare.match(/\.\*/g) || []).length > 1 || /[()*+?{}]/.test(bare.replace(/\.\*/, ''))) return false;
        try { return new RegExp(pattern, 'i').test(value); } catch { return false; }
      };
      const report = (value, verified = false) => {
        if (!interacted || !value || value.length > 16384 || seen.size >= 48) return;
        let url;
        try { url = new URL(value, document.baseURI); } catch { return; }
        if (!['http:', 'https:'].includes(url.protocol) || seen.has(url.href)) return;
        const host = url.hostname.toLowerCase().replace(/\.$/, '');
        if (marcoAdHosts.some(ad => host === ad || host.endsWith('.' + ad))) return;
        const rule = ruleFor(url);
        if (rule?.exclude.some(pattern => matches(url.href, pattern))) return;
        const hasMediaFormat = !embeddedAddress(url) && (
          media.test(url.pathname) || /^(?:m3u8|mp4|hls)$/i.test(url.searchParams.get('format') ?? '')
        );
        if (!verified && !hasMediaFormat && !rule?.include.some(pattern => matches(url.href, pattern))) return;
        seen.add(url.href);
        window.webkit.messageHandlers.mediaCandidate.postMessage({ url: url.href, verified });
      };
      let clicked = false;
      const observeVideo = () => {
        for (const node of document.querySelectorAll('video, video source')) {
          report(node.currentSrc || node.getAttribute('src'));
        }
        if (marcoInteractive || clicked || seen.size || !['http:', 'https:'].includes(location.protocol)) return;
        const rule = ruleFor(new URL(location.href));
        for (const name of rule?.playControls ?? []) {
          const known = controls.has(name);
          const isSelector = /^(?:button)?[.#](?:play|btn[-_]?play|video[-_]?play)[\w-]{0,32}$/i.test(name) ||
            /^(?:button)?\[data-(?:action|control|role)=(?:"play"|'play'|play)\]$/i.test(name);
          if (!known && !isSelector) continue;
          const button = known ? document.getElementsByClassName(name)[0] : document.querySelector(name);
          const player = button?.closest('.video-js, .dplayer, .plyr, .artplayer-app, .jwplayer');
          if (!button || button.closest('form, a, dialog, [role="dialog"]') || !player) continue;
          clicked = true;
          button.click();
          break;
        }
      };
      let pending = false;
      new MutationObserver(() => {
        if (pending) return;
        pending = true;
        setTimeout(() => { pending = false; observeVideo(); }, 25);
      }).observe(document, {
        childList: true, subtree: true, attributes: true, attributeFilter: ['src']
      });
      document.addEventListener('loadedmetadata', event => {
        if (event.isTrusted && event.target instanceof HTMLVideoElement && event.target.videoWidth > 0) {
          report(event.target.currentSrc, true);
        }
      }, true);
      document.addEventListener('DOMContentLoaded', observeVideo, { once: true });
      if (marcoInteractive) document.addEventListener('click', event => {
        if (!event.isTrusted) return;
        interacted = true;
        setTimeout(observeVideo, 25);
      }, true);
      if (typeof PerformanceObserver === 'function') {
        const followPlayer = value => {
          if (!marcoDetectPlayer || window !== window.top || !document.body || value.length > 16384) return false;
          let url;
          try { url = new URL(value, document.baseURI); } catch { return false; }
          if (!['http:', 'https:'].includes(url.protocol) || !/player/i.test(url.hostname + url.pathname) ||
              !embeddedAddress(url) || url.href === location.href) return false;
          const host = url.hostname.replace(/\.$/, '');
          if (marcoAdHosts.some(ad => host === ad || host.endsWith('.' + ad)) ||
              ruleFor(url)?.exclude.some(pattern => matches(url.href, pattern))) return true;
          if (!followed.has(url.href) && followed.size < 3) {
            followed.add(url.href);
            const frame = document.createElement('iframe');
            frame.setAttribute('aria-hidden', 'true');
            frame.setAttribute('tabindex', '-1');
            frame.style.cssText = 'position:absolute;width:1px;height:1px;opacity:0;pointer-events:none';
            frame.src = url.href;
            document.body.appendChild(frame);
          }
          return true;
        };
        new PerformanceObserver(entries => entries.getEntries().forEach(entry => {
          if (!followPlayer(entry.name)) report(entry.name);
        }))
          .observe({ type: 'resource', buffered: true });
      }
    })();
  """#
}
