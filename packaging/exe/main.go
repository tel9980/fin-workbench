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
//   -v            只打印版本号后退出
package main

import (
	_ "embed"
	"errors"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"runtime"
	"syscall"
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
	showVer := flag.Bool("v", false, "只打印版本号后退出")
	flag.Usage = usage
	flag.Parse()

	if *showVer {
		fmt.Printf("%s v%s（%s/%s）\n", appTitle, buildVersion, runtime.GOOS, runtime.GOARCH)
		return
	}

	if len(page) == 0 {
		die("这个 exe 里没有内嵌页面，构建时漏了 index.html。请重新下载完整文件。")
	}

	addr, url, err := listen(*port)
	if err != nil {
		die(explainListenErr(err))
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
				fmt.Printf("  [!] 自动打开浏览器没成功（%v）\n", err)
				fmt.Println("      不影响使用：把上面的地址复制到浏览器地址栏回车即可。")
			}
		}()
	}

	if err := srv.Serve(addr); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Printf("[×] 服务异常退出：%v", err)
		pause()
	}
}

func usage() {
	fmt.Printf(`%s 免安装版 v%s

直接双击运行即可：它会起一个只在本机（127.0.0.1）监听的小服务，并打开浏览器。
账套数据存在浏览器本地存储里，不在这个程序里。

用法：
  %s [参数]

参数：
  -port 17777   监听端口（默认 17777；被占用会自动往后挪 30 个；0 = 让系统挑）
  -noopen       启动后不自动打开浏览器（服务器上跑、或想自己复制地址时用）
  -v            只打印版本号后退出
  -h, --help    显示这段帮助

常见问题：
  · 双击后闪一下就没了 —— 多半是端口全被占用或被安全软件拦了，请改用命令行运行看提示。
  · 页面打不开 —— 看窗口里的「地址」，手动复制到浏览器；或换个浏览器（推荐 Chrome / Edge）。
  · 换电脑数据不见了 —— 数据在浏览器里，换电脑要在旧机器上「数据 → 备份」导出，再到新机器恢复。
`, appTitle, buildVersion, executableName())
}

func executableName() string {
	if len(os.Args) > 0 {
		if i := lastSep(os.Args[0]); i >= 0 && i+1 < len(os.Args[0]) {
			return os.Args[0][i+1:]
		}
		if os.Args[0] != "" {
			return os.Args[0]
		}
	}
	return "财务工作台"
}

func lastSep(s string) int {
	for i := len(s) - 1; i >= 0; i-- {
		if s[i] == '/' || s[i] == '\\' {
			return i
		}
	}
	return -1
}

// explainListenErr 把底层网络错误翻成人话 —— 双击运行的窗口一闪而过时，
// 用户唯一能看到的就是这几行字。
func explainListenErr(err error) string {
	var sb []string
	sb = append(sb, "起不来：端口一个都占不上。")
	if errors.Is(err, syscall.EADDRINUSE) {
		sb = append(sb, "  原因：17777 起的 30 个端口都被别的程序占了。")
		sb = append(sb, "  办法：关掉那个程序，或用命令行运行：财务工作台.exe -port 0（让系统自己挑端口）")
	} else if errors.Is(err, syscall.EACCES) {
		sb = append(sb, "  原因：系统不让监听端口（安全软件 / 权限不足）。")
		sb = append(sb, "  办法：把本程序加入安全软件白名单，或换一个目录再试。")
	} else {
		sb = append(sb, "  原始错误："+err.Error())
		sb = append(sb, "  办法：用命令行运行本程序（在地址栏输入 cmd 回车，再把 exe 拖进去回车），就能看到完整提示。")
	}
	return joinLines(sb)
}

func joinLines(xs []string) string {
	out := ""
	for i, s := range xs {
		if i > 0 {
			out += "\n"
		}
		out += s
	}
	return out
}

// die 打印中文原因，并停住窗口让人看清楚（双击运行时窗口默认会立刻关闭）。
func die(msg string) {
	fmt.Printf("\n[×] %s\n\n", msg)
	fmt.Print("按回车键退出…")
	pause()
	os.Exit(1)
}

func pause() {
	_, _ = fmt.Scanln()
}

// listen 按偏好端口起监听；端口被占就往后挪，最后一招是交给系统挑。
func listen(prefer int) (net.Listener, string, error) {
	var lastErr error
	if prefer > 0 {
		for p := prefer; p < prefer+30; p++ {
			if ln, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", p)); err == nil {
				return ln, fmt.Sprintf("http://127.0.0.1:%d/", p), nil
			} else {
				lastErr = err
			}
		}
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		if lastErr != nil {
			return nil, "", lastErr
		}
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
		return fmt.Errorf("没找到 xdg-open（这台机器没装桌面环境？）")
	}
}
