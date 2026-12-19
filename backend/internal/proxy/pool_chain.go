package proxy

import (
	"encoding/json"
	"fmt"
	"net/url"
	"strings"

	"ant-chrome/backend/internal/config"
)

// Persist references only. Resolve all hops against the same pool snapshot for each launch.
const poolChainPrefix = "chain+pool://"

type poolChain struct {
	NodeIDs []string `json:"nodeIds"`
	// R1/R2 stored two references separately.
	FirstID   string `json:"firstId"`
	SecondID  string `json:"secondId"`
	LocalPort int    `json:"localPort,omitempty"`
	hops      []config.BrowserProxy
}

func isPoolChain(src string) bool {
	return strings.HasPrefix(strings.ToLower(strings.TrimSpace(src)), poolChainPrefix)
}

func resolvePoolChain(src string, pool []config.BrowserProxy, self string) (poolChain, error) {
	var c poolChain
	if !isPoolChain(src) {
		return c, fmt.Errorf("不是代理池链路")
	}
	data, err := url.PathUnescape(strings.TrimSpace(src)[len(poolChainPrefix):])
	if err != nil || json.Unmarshal([]byte(data), &c) != nil || c.LocalPort < 0 || c.LocalPort > 65535 {
		return c, fmt.Errorf("链式代理配置无效")
	}
	if c.NodeIDs == nil {
		c.NodeIDs = []string{c.FirstID, c.SecondID}
	}
	if len(c.NodeIDs) < 2 {
		return c, fmt.Errorf("链式代理至少需要两个节点")
	}
	byID := make(map[string]int, len(pool))
	for i := range pool {
		byID[strings.ToLower(strings.TrimSpace(pool[i].ProxyId))] = i
	}
	seen := make(map[string]int, len(c.NodeIDs))
	for i, ref := range c.NodeIDs {
		id := strings.ToLower(strings.TrimSpace(ref))
		if id == "" || strings.EqualFold(id, strings.TrimSpace(self)) {
			return c, fmt.Errorf("第%d跳引用无效", i+1)
		}
		if prev, ok := seen[id]; ok {
			return c, fmt.Errorf("第%d跳与第%d跳重复，请选择不同节点", i+1, prev+1)
		}
		seen[id] = i
		index, ok := byID[id]
		if !ok || pool[index].SourceMissing {
			return c, fmt.Errorf("第%d跳已删除或已从订阅下线，请重新选择", i+1)
		}
		p := pool[index]
		p.ProxyConfig = normalizeNodeScheme(strings.TrimSpace(p.ProxyConfig))
		raw := strings.ToLower(p.ProxyConfig)
		if raw == "" || raw == "direct://" || strings.HasPrefix(raw, "virtual://") || strings.HasPrefix(raw, "chain+") || id == "__direct__" {
			return c, fmt.Errorf("第%d跳只能选择已导入的实体节点", i+1)
		}
		c.hops = append(c.hops, p)
	}
	return c, nil
}

// An updated subscription can retain its ID. Do not reuse a bridge with stale credentials.
func PoolBridgeKey(src, dns, engine string, pool []config.BrowserProxy) string {
	if isPoolChain(src) {
		c, err := resolvePoolChain(src, pool, "")
		if err != nil {
			return ""
		}
		for _, p := range c.hops {
			src += "|" + computeNodeKey(p.ProxyConfig)
		}
	}
	return ComputeBridgeKey(src, dns, engine)
}

func (c poolChain) kernels() []string {
	common := []string{ProxyKernelXray, ProxyKernelSingBox, ProxyKernelMihomo}
	for _, p := range c.hops {
		protocol := DetectProxyProtocol(p.ProxyConfig)
		if protocol == "http" || protocol == "https" || protocol == "socks5" {
			continue
		}
		supported := SupportedKernelsForProtocol(protocol, p.ProxyConfig, nil, "")
		next := common[:0]
		for _, k := range common {
			if containsKernel(supported, k) {
				next = append(next, k)
			}
		}
		common = next
	}
	return common
}

func (c poolChain) build(engine string) ([]map[string]any, error) {
	nodes := make([]map[string]any, len(c.hops))
	var previous string
	for i, p := range c.hops {
		var err error
		switch engine {
		case ProxyKernelXray:
			nodes[i], err = chainXrayNode(p.ProxyConfig)
		case ProxyKernelSingBox:
			nodes[i], err = chainSingBoxNode(p.ProxyConfig)
		case ProxyKernelMihomo:
			nodes[i], err = buildMihomoNode(p.ProxyConfig)
		default:
			return nodes, fmt.Errorf("该内核不支持链式代理")
		}
		if err != nil || nodes[i] == nil {
			return nodes, fmt.Errorf("第%d跳无法由 %s 解析，请检查协议和节点配置", i+1, engine)
		}
		node := nodes[i]
		tag := fmt.Sprintf("hop-%d", i+1)
		switch engine {
		case ProxyKernelXray:
			node["tag"] = tag
			if i > 0 {
				node["proxySettings"] = map[string]any{"tag": previous, "transportLayer": true}
			}
		case ProxyKernelSingBox:
			if i == len(nodes)-1 {
				tag = "proxy-out"
			}
			node["tag"] = tag
			if i > 0 {
				node["detour"] = previous
			}
		case ProxyKernelMihomo:
			node["name"] = tag
			delete(node, "dialer-proxy")
			if i > 0 {
				node["dialer-proxy"] = previous
			}
		}
		previous = tag
	}
	return nodes, nil
}

func chainXrayNode(raw string) (map[string]any, error) {
	standard, node, err := ParseProxyNode(raw)
	if err != nil || standard == "" {
		return node, err
	}
	spec, err := parseStandardBridgeSpec(standard, false)
	if err != nil || spec == nil {
		return nil, fmt.Errorf("无效标准节点")
	}
	return chainSocks5Outbound(chainSocks5Hop{Protocol: spec.Scheme, Server: spec.Server, Port: spec.Port, Username: spec.Username, Password: spec.Password}, "", ""), nil
}

func chainSingBoxNode(raw string) (map[string]any, error) {
	switch DetectProxyProtocol(raw) {
	case "http", "https", "socks5":
		standard, _, err := ParseProxyNode(raw)
		if err != nil {
			return nil, err
		}
		spec, err := parseStandardBridgeSpec(standard, false)
		if err != nil || spec == nil {
			return nil, fmt.Errorf("无效标准节点")
		}
		out := map[string]any{"type": "http", "server": spec.Server, "server_port": spec.Port}
		if spec.Scheme == "socks5" {
			out["type"] = "socks"
			out["version"] = "5"
		}
		if spec.Scheme == "https" {
			out["tls"] = map[string]any{"enabled": true, "server_name": spec.Server}
		}
		if spec.Username != "" {
			out["username"], out["password"] = spec.Username, spec.Password
		}
		return out, nil
	}
	return BuildSingBoxOutbound(raw)
}

// Single nodes keep their existing builder. Chained engines receive the exit
// as the default outbound and all preceding hops as named dependencies.
func buildBridgeNodes(src string, pool []config.BrowserProxy, self, engine string, single func(string) (map[string]any, error)) (map[string]any, []map[string]any, int, error) {
	if !isPoolChain(src) {
		node, err := single(src)
		return node, nil, 0, err
	}
	c, err := resolvePoolChain(src, pool, self)
	if err != nil {
		return nil, nil, 0, err
	}
	nodes, err := c.build(engine)
	if err != nil {
		return nil, nil, 0, err
	}
	last := len(nodes) - 1
	return nodes[last], nodes[:last], c.LocalPort, nil
}
