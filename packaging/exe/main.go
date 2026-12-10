// 财务工作台 —— 免安装版（Windows .exe / macOS / Linux 单一可执行文件）
//
// 为什么不是「把 html 拖进浏览器」：
//   双击 html 走的是 file:// 协议，浏览器把它当成一个没有站点的陌生页面，
//   localStorage / IndexedDB 在 file:// 下各家浏览器行为不一（Chrome 每次换路径就换存储，
//   Edge 甚至可能直接禁用），账套会「录完就没了」。
//   所以这里起一个只监听本机 127.0.0.1 的极小 HTTP 服务，让页面跑在
//   http://127.0.0.1:端口 这个正常来源上 —— 存储行为跟网页版完全一致。
//
// 它不联网、不写系统目录、不需要管理员权限：
//   账套数据全部存在浏览器自己的本地存储里，跟这个 exe 无关。
//   换电脑 / 重装系统之前，记得在页面里「数据 → 备份」导出一份 JSON。
//
// 参数（普通用户不需要）：
//   -port 17777   指定端口；0 = 自动挑一个空闲端口
//   -noopen       启动后不自动打开浏览器（服务器上跑、或想自己复制地址时用）
package main

import (
	_ "embed"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"runtime"
	"time"
)

//go:embed index.html
var page []byte

const appTitle = "财务工作台"

func main() {
	log.SetFlags(0)
	log.SetPrefix("")

	port := flag.Int("port", 17777, "监听端口；0 = 自动挑一个空闲端口")
	noOpen := flag.Bool("noopen", false, "启动后不自动打开浏览器")
	flag.Parse()

	addr, url, err := listen(*port)
	if err != nil {
		fmt.Printf("\n[×] 起不来：%v\n\n", err)
		fmt.Print("按回车键退出…")
		_, _ = fmt.Scanln()
		os.Exit(1)
	}
	if len(page) == 0 {
		fmt.Println("[×] 这个 exe 里没有内嵌页面，构建时漏了 index.html。")
		os.Exit(1)
	}

	mux := http.NewServeMux()
	mux.HandleFunc("/healthz", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		_, _ = w.Write([]byte("ok " + fmt.Sprint(len(page))))
	})
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		// 只有首页和它自己的路径给页面；其余一律回落首页（单文件应用，没有别的资源）
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store, must-revalidate")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		_, _ = w.Write(page)
	})

	srv := &http.Server{
		Handler:           mux,
		ReadHeaderTimeout: 5 * time.Second,
	}

	fmt.Printf("\n  %s 已启动（免安装版，v%s）\n", appTitle, buildVersion)
	fmt.Printf("  地址：%s\n", url)
	fmt.Printf("  页面大小：%.2f MB\n\n", float64(len(page))/1024/1024)
	fmt.Println("  提醒：")
	fmt.Println("    · 不要关掉这个窗口 —— 关了就相当于把服务停了，网页会连不上。")
	fmt.Println("    · 账套存在浏览器里，不在这个 exe 里；换电脑前请在页面里「数据 → 备份」导出。")
	fmt.Println("    · 用完后：先关网页，再关这个窗口即可退出。")
	fmt.Println()
	fmt.Println("  —— 窗口保持开着就行，下面不会有别的输出。Ctrl+C 退出。")

	if !*noOpen {
		go func() {
			time.Sleep(300 * time.Millisecond)
			if err := openBrowser(url); err != nil {
				fmt.Printf("  [!] 自动打开浏览器失败（%v），请手动复制上面的地址到浏览器。\n", err)
			}
		}()
	}

	if err := srv.Serve(addr); err != nil && err != http.ErrServerClosed {
		log.Printf("[×] 服务异常退出：%v", err)
	}
}

// listen 按偏好端口起监听；端口被占就往后挪，最后一招是交给系统挑。
func listen(prefer int) (net.Listener, string, error) {
	if prefer > 0 {
		for p := prefer; p < prefer+30; p++ {
			if ln, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", p)); err == nil {
				return ln, fmt.Sprintf("http://127.0.0.1:%d/", p), nil
			}
		}
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, "", err
	}
	return ln, fmt.Sprintf("http://127.0.0.1:%d/", ln.Addr().(*net.TCPAddr).Port), nil
}

// openBrowser 用各系统最省事的办法把默认浏览器拉到这个地址。
func openBrowser(url string) error {
	switch runtime.GOOS {
	case "windows":
		// rundll32 的 FileProtocolHandler 走的是系统关联，不需要 cmd /c start 的引号把戏
		return exec.Command("rundll32", "url.dll,FileProtocolHandler", url).Start()
	case "darwin":
		return exec.Command("open", url).Start()
	default:
		if p, err := exec.LookPath("xdg-open"); err == nil {
			return exec.Command(p, url).Start()
		}
		return fmt.Errorf("没找到 xdg-open")
	}
}
