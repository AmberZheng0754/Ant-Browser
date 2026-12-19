package proxy

import (
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"ant-chrome/backend/internal/config"
)

func poolChainFixture(first, second string) []config.BrowserProxy {
	return []config.BrowserProxy{
		{ProxyId: "a", ProxyConfig: first, ProxyName: "entry"},
		{ProxyId: "b", ProxyConfig: second, ProxyName: "exit"},
		{ProxyId: "chain", ProxyConfig: poolChainPrefix + url.PathEscape(`{"firstId":"a","secondId":"b"}`), ProxyName: "chain"},
	}
}

func TestPoolChainKernelAndDirection(t *testing.T) {
	const vless = "vless://11111111-1111-4111-8111-111111111111@example.com:443?security=tls&type=tcp"
	const trojan = "name: front\ntype: trojan\nserver: proxy.example.org\nport: 443\npassword: test-only\nsni: proxy.example.org"
	const socks = "socks5://alice:sample@127.0.0.1:1080"
	const hy2 = "hysteria2://test-only@example.com:443?sni=example.com"
	for _, tc := range []struct{ first, second, connector, engine string }{
		{trojan, vless, "xray", "xray"}, {vless, socks, "xray", "xray"},
		{hy2, socks, "xray", "sing-box"}, {socks, hy2, "xray", "sing-box"},
		{trojan, vless, "mihomo", "mihomo"}, {hy2, vless, "mihomo", "mihomo"},
		{hy2, vless, "xray", ""}, {socks, "https://localhost:4443", "xray", "xray"},
	} {
		pool := poolChainFixture(tc.first, tc.second)
		got, err := ResolveProxyKernelForConnector("", pool, "chain", tc.connector)
		if tc.engine == "" {
			if err == nil {
				t.Error("unexpected cross-stack fallback")
			}
			continue
		}
		if err != nil || got.Kernel != tc.engine {
			t.Fatalf("kernel %s: %+v %v", tc.engine, got, err)
		}
		if ok, why := ValidateProxyConfigWithConnector("", pool, "chain", tc.connector); !ok {
			t.Fatalf("%s: %s", tc.engine, why)
		}
		d := BuildProxyDiagnostic("", pool, "chain", BuildDiagnosticOptions{ConnectorType: tc.connector})
		if !d.Ok || len(d.Outbounds) != 2 {
			t.Fatalf("diagnostic failed: %v", d.Errors)
		}
		exit := d.Outbounds[1].(map[string]any)
		if !strings.Contains(fmt.Sprint(exit), "first-hop") {
			t.Errorf("%s exit not routed through entry", tc.engine)
		}
		if strings.Contains(fmt.Sprint(d.Outbounds), "test-only") || strings.Contains(fmt.Sprint(d.Outbounds), "sample") {
			t.Errorf("%s diagnostic leaked credentials", tc.engine)
		}
	}
}

func TestPoolChainRejectsMissingAndRecursiveRefs(t *testing.T) {
	pool := poolChainFixture("http://localhost:8000", "socks5://localhost:1080")
	raw := pool[2].ProxyConfig
	key := PoolBridgeKey(raw, "", "xray", pool)
	pool[1].ProxyConfig = "socks5://localhost:1081"
	if key == PoolBridgeKey(raw, "", "xray", pool) {
		t.Fatal("stale bridge after subscription update")
	}
	pool[1].SourceMissing = true
	if ok, why := ValidateProxyConfigWithConnector("", pool, "chain", "xray"); ok || !strings.Contains(why, "第2跳") {
		t.Errorf("missing exit: %s", why)
	}
	pool[1].SourceMissing = false
	for _, bad := range []string{"", "direct://", "virtual://g", raw, "chain+socks5://invalid"} {
		pool[1].ProxyConfig = bad
		if ok, _ := ValidateProxyConfigWithConnector("", pool, "chain", "xray"); ok {
			t.Errorf("accepted %q", bad)
		}
	}
	for _, bad := range []string{`{"firstId":"a","secondId":"a"}`, `{"firstId":"chain","secondId":"b"}`, `{"firstId":"missing","secondId":"a"}`, `{"firstId":"a","secondId":"b","localPort":65536}`, "%"} {
		if _, err := resolvePoolChain(poolChainPrefix+bad, pool, "chain"); err == nil {
			t.Errorf("accepted %q", bad)
		}
	}
}

// Each CONNECT server accepts only its intended next hop. No external traffic.
func localChainHop(t *testing.T, destination string, hits *atomic.Int32) string {
	t.Helper()
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "CONNECT" || r.Host != destination {
			http.Error(w, "unexpected destination", 403)
			return
		}
		upstream, err := net.DialTimeout("tcp", destination, 2*time.Second)
		if err != nil {
			http.Error(w, "dial", 502)
			return
		}
		defer upstream.Close()
		client, _, err := w.(http.Hijacker).Hijack()
		if err != nil {
			return
		}
		defer client.Close()
		hits.Add(1)
		fmt.Fprint(client, "HTTP/1.1 200 Connection Established\r\n\r\n")
		go func() { io.Copy(upstream, client); upstream.Close() }()
		io.Copy(client, upstream)
	}))
	t.Cleanup(s.Close)
	return s.URL
}

func TestPoolChainLoopback(t *testing.T) {
	for _, key := range []string{"ANT_TEST_XRAY", "ANT_TEST_SINGBOX", "ANT_TEST_MIHOMO"} {
		t.Run(key, func(t *testing.T) {
			binary := os.Getenv(key)
			if binary == "" {
				t.Skipf("set %s to a local executable", key)
			}
			if !filepath.IsAbs(binary) {
				t.Fatal("expected absolute core path")
			}
			target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { fmt.Fprint(w, "two hops") }))
			defer target.Close()
			var a, b atomic.Int32
			exit := localChainHop(t, target.Listener.Addr().String(), &b)
			entry := localChainHop(t, strings.TrimPrefix(exit, "http://"), &a)
			pool := poolChainFixture(entry, exit)
			cfg := &config.Config{}
			var local string
			var err error
			switch key {
			case "ANT_TEST_XRAY":
				cfg.Browser.XrayBinaryPath = binary
				mgr := NewXrayManager(cfg, t.TempDir())
				defer mgr.StopAll()
				local, _, err = mgr.AcquireBridge("", pool, "chain")
			case "ANT_TEST_SINGBOX":
				cfg.Browser.SingBoxBinaryPath = binary
				mgr := NewSingBoxManager(cfg, t.TempDir())
				defer mgr.StopAll()
				local, _, err = mgr.AcquireBridge("", pool, "chain")
			case "ANT_TEST_MIHOMO":
				cfg.Browser.ClashBinaryPath = binary
				mgr := NewClashManager(cfg, t.TempDir())
				if db := os.Getenv("ANT_TEST_MMDB"); db != "" {
					work := mgr.resolveMihomoWorkdir(PoolBridgeKey(pool[2].ProxyConfig, "", ProxyKernelMihomo, pool))
					if err := os.MkdirAll(work, 0700); err != nil {
						t.Fatal(err)
					}
					data, err := os.ReadFile(db)
					if err != nil {
						t.Fatal(err)
					}
					if err := os.WriteFile(filepath.Join(work, "Country.mmdb"), data, 0600); err != nil {
						t.Fatal(err)
					}
				}
				defer mgr.StopAll()
				local, _, err = mgr.AcquireNodeBridge("", pool, "chain")
			}
			if err != nil {
				t.Fatal(err)
			}
			u, err := url.Parse(local)
			if err != nil {
				t.Fatal(err)
			}
			tr := &http.Transport{Proxy: http.ProxyURL(u), DisableKeepAlives: true}
			client := http.Client{Timeout: 6 * time.Second, Transport: tr}
			resp, err := client.Get(target.URL)
			if err != nil {
				t.Fatalf("entry=%d exit=%d: %v", a.Load(), b.Load(), err)
			}
			defer resp.Body.Close()
			body, _ := io.ReadAll(resp.Body)
			if string(body) != "two hops" || a.Load() == 0 || b.Load() == 0 {
				t.Fatalf("wrong route: entry=%d exit=%d", a.Load(), b.Load())
			}
		})
	}
}
