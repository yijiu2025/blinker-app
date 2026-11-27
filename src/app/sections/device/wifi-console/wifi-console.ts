import { Component, OnInit, OnDestroy, ChangeDetectorRef, Input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { IonicModule, ToastController, AlertController } from '@ionic/angular';
import { DeviceService } from 'src/app/core/services/device.service';
import { DataService } from 'src/app/core/services/data.service';
import { BlinkerDevice } from 'src/app/core/model/device.model';

/**
 * 随身WiFi 专用控制台
 * 设备端为被动模式：App 定时发 {"get":"state"} 拉取，设备不主动上报
 */
@Component({
  selector: 'wifi-console',
  templateUrl: './wifi-console.html',
  styleUrls: ['./wifi-console.scss'],
  standalone: true,
  imports: [CommonModule, FormsModule, IonicModule]
})
export class WifiConsolePage implements OnInit, OnDestroy {

  /** 作为子组件嵌入设备页时由父组件传入 */
  @Input() deviceInput: BlinkerDevice;
  @Input() idInput: string;
  /** 嵌入模式：隐藏自带 header，只渲染内容 */
  @Input() embedded = false;

  device: BlinkerDevice;
  id: string;

  /** 当前 Tab: overview | network | clients | vpn | access */
  segment = 'overview';

  /** 拉取定时器 */
  private pullTimer: any;
  private refreshTimer: any;

  /** 加载态 */
  loading = true;
  lastUpdate = '';

  /** 表单 */
  ssid = '';
  pwd = '';
  apn = '';
  slot = 0;

  /** APN 选项（设备返回的原始文本解析后） */
  apnOptions: { carrier: string; apn: string }[] = [];

  /** 连接设备列表 */
  clientList: { ip: string; mac: string; name: string }[] = [];

  /** 限速输入 */
  limitIp = '';
  limitDown = 4096;
  limitUp = 1024;

  /** 命令回显（最近一条） */
  lastResult = '';

  /** 是否正在执行命令 */
  busy = false;

  constructor(
    private route: ActivatedRoute,
    public deviceService: DeviceService,
    private dataService: DataService,
    private toast: ToastController,
    private alert: AlertController,
    private cdr: ChangeDetectorRef
  ) { }

  ngOnInit() {
    // 延迟初始化：嵌入模式下父组件 createComponent 后才设置 @Input
    setTimeout(() => this.initConsole(), 40);
  }

  initConsole() {
    this.id = this.idInput || this.route.snapshot.paramMap.get('id');
    this.device = this.deviceInput
      || (this.dataService.device && this.dataService.device.dict
          ? this.dataService.device.dict[this.id] : null);
    if (!this.device) {
      this.toast.create({ message: '设备不存在', duration: 2000 }).then(t => t.present());
      return;
    }
    // 首次拉取
    this.pull();
    // 被动模式：每 5 秒向设备拉一次数据
    this.pullTimer = setInterval(() => this.pull(), 5000);
    // 界面刷新（数据来自 device.data，MQTT 回包后自动更新）
    this.refreshTimer = setInterval(() => {
      this.loading = false;
      this.lastUpdate = new Date().toLocaleTimeString();
      this.cdr.detectChanges();
    }, 1000);
  }

  ngOnDestroy() {
    if (this.pullTimer) clearInterval(this.pullTimer);
    if (this.refreshTimer) clearInterval(this.refreshTimer);
  }

  /** 向设备拉取状态（设备端被动响应） */
  pull() {
    if (!this.device) return;
    this.deviceService.pubMessage(this.device, '{"get":"state"}');
  }

  /** 发命令 */
  send(cmd: object | string, tip?: string) {
    if (!this.device) return;
    const msg = typeof cmd === 'string' ? cmd : JSON.stringify(cmd);
    this.deviceService.pubMessage(this.device, msg);
    if (tip) this.toast.create({ message: tip, duration: 1500 }).then(t => t.present());
  }

  /** 读取设备上报的数据（device.data） */
  get data(): any {
    return (this.device && this.device.data) ? this.device.data : {};
  }

  /** 取数值字段（兼容 {val:xx} 和直接值） */
  num(key: string, def: any = '--'): any {
    const v = this.data[key];
    if (v == null) return def;
    if (typeof v === 'object') {
      if (v.val !== undefined) return v.val;
      if (v.tex !== undefined) return v.tex;
      return def;
    }
    return v;
  }

  /** 取文本字段 */
  txt(key: string, def = '--'): string {
    const v = this.data[key];
    if (v == null) return def;
    if (typeof v === 'object') return v.tex !== undefined ? v.tex : (v.val !== undefined ? String(v.val) : def);
    return String(v);
  }

  /** 在线状态 */
  get online(): boolean {
    return this.data['state'] === 'online';
  }

  /** 热点是否开 */
  get hotspotOn(): boolean {
    const v = this.data['hotspot'];
    if (v == null) return false;
    if (typeof v === 'object') return v.swi === 'on' || v.tex === '开' || v === 'on';
    return v === 'on' || v === '开';
  }

  /** 开关热点（双状态：一个控件） */
  toggleHotspot(ev: any) {
    const on = ev.detail.checked;
    this.send({ cmd: on ? 'hotspot_on' : 'hotspot_off' }, on ? '正在开启热点…' : '正在关闭热点…');
    // 3 秒后拉一次确认实际状态
    setTimeout(() => this.pull(), 3000);
    setTimeout(() => this.pull(), 8000);
  }

  /** 移动数据开关 */
  toggleData(ev: any) {
    const on = ev.detail.checked;
    this.send({ cmd: on ? 'data_on' : 'data_off' }, on ? '开启移动数据' : '关闭移动数据');
    setTimeout(() => this.pull(), 2500);
  }

  get dataOn(): boolean {
    const v = this.data['dataEnabled'];
    return v === 1 || v === '1' || v === true || v === 'true';
  }

  /** 重启 */
  async reboot() {
    const a = await this.alert.create({
      header: '确认重启',
      message: '设备将断开所有连接并重启，确定吗？',
      buttons: [
        { text: '取消', role: 'cancel' },
        {
          text: '重启', handler: () => {
            this.send({ cmd: 'reboot' }, '设备将在 3 秒后重启');
          }
        }
      ]
    });
    await a.present();
  }

  /** 保存 SSID */
  saveSsid() {
    if (!this.ssid || this.ssid.length < 1) {
      this.toast.create({ message: '请输入热点名称', duration: 1500 }).then(t => t.present());
      return;
    }
    this.send({ cmd: 'ssid', name: this.ssid }, '已发送，热点将重启');
  }

  /** 保存密码 */
  savePwd() {
    if (!this.pwd || this.pwd.length < 8) {
      this.toast.create({ message: '密码至少 8 位', duration: 1800 }).then(t => t.present());
      return;
    }
    this.send({ cmd: 'pwd', pwd: this.pwd }, '已发送，热点将重启');
  }

  /** 载入 APN 列表 */
  loadApn() {
    this.send({ cmd: 'apn_list' }, '正在获取 APN 列表…');
    // 设备会通过 apnList 字段回传（见设备端实现）
    setTimeout(() => {
      const raw = this.data['apnRaw'];
      if (raw && typeof raw === 'string') this.parseApn(raw);
    }, 3000);
  }

  parseApn(raw: string) {
    const list: { carrier: string; apn: string }[] = [];
    raw.split('\n').forEach(line => {
      const s = line.trim();
      if (!s || s.indexOf('|') < 0) return;
      const [carrier, apn] = s.split('|');
      if (carrier && apn) list.push({ carrier, apn });
    });
    this.apnOptions = list.slice(0, 60);
  }

  /** 设置 APN */
  saveApn() {
    if (!this.apn) return;
    this.send({ cmd: 'apn', apn: this.apn }, '已设置 APN: ' + this.apn);
  }

  /** 切换卡槽 */
  switchSlot(n: number) {
    this.slot = n;
    this.send({ cmd: 'slot', n: n }, '已切换到卡槽 ' + (n + 1) + '（重启后生效）');
  }

  /** 刷新终端列表 */
  loadClients() {
    this.send({ cmd: 'clients' }, '正在获取终端列表…');
    setTimeout(() => this.parseClients(), 3000);
  }

  parseClients() {
    const raw = this.data['clientsRaw'];
    if (!raw || typeof raw !== 'string') return;
    const list: { ip: string; mac: string; name: string }[] = [];
    raw.split('\n').forEach(line => {
      const s = line.trim();
      const m = s.match(/^IP=([\d.]+)\|MAC=([0-9a-fA-F:]+)(?:\|NAME=(.*))?$/);
      if (m) list.push({ ip: m[1], mac: m[2], name: m[3] || '' });
      const a = s.match(/^ARP=([\d.]+)\|([0-9a-fA-F:]+)\|/);
      if (a && !list.find(x => x.ip === a[1])) list.push({ ip: a[1], mac: a[2], name: '' });
    });
    this.clientList = list;
  }

  /** 单设备限速 */
  applyLimit() {
    if (!this.limitIp) {
      this.toast.create({ message: '请输入要限速的 IP', duration: 1500 }).then(t => t.present());
      return;
    }
    this.send({ cmd: 'limit', ip: this.limitIp, down: this.limitDown, up: this.limitUp },
      `限速 ${this.limitIp}: ↓${this.limitDown}kbps ↑${this.limitUp}kbps`);
  }

  /** 全局限速 */
  applyLimitAll() {
    this.send({ cmd: 'limit', ip: 'all', down: this.limitDown, up: this.limitUp },
      `全部限速: ↓${this.limitDown} ↑${this.limitUp}`);
  }

  clearLimit() {
    this.send({ cmd: 'limit_clear' }, '已清除限速');
  }

  /** 恢复 4G（关中继） */
  relayOff() {
    this.send({ cmd: 'relay_off' }, '正在恢复 4G 模式…');
  }

  /** 仅管理模式是否开启 */
  get manageOn(): boolean {
    const v = this.data['manage'];
    if (v == null) return false;
    if (typeof v === 'object') return v.swi === 'on';
    return v === 'on';
  }

  /** 开关「仅管理模式」：客户端只能访问后台，无法上网 */
  toggleManage(ev: any) {
    const on = ev.detail.checked;
    this.send({ cmd: 'manage_mode', on: on ? 1 : 0 },
      on ? '已开启仅管理模式（客户端只能进后台）' : '已恢复上网');
    setTimeout(() => this.pull(), 1500);
    setTimeout(() => this.pull(), 4000);
  }

  /** 彻底断网：同时关闭 4G（云控也会断） */
  async cutData() {
    const a = await this.alert.create({
      header: '彻底断网',
      message: '将同时关闭 4G 数据和客户端转发。之后远程云控失效，只能通过 WiFi 访问管理后台。确定吗？',
      buttons: [
        { text: '取消', role: 'cancel' },
        {
          text: '确定断网', handler: () => {
            this.send({ cmd: 'manage_mode', on: 1, cut: 1 }, '已彻底断网');
            setTimeout(() => this.pull(), 2000);
          }
        }
      ]
    });
    await a.present();
  }

  /** ===== VPN ===== */
  vpnType = 'ovpn';
  vpnConfText = '';
  vpnLogText = '';

  /** 解析设备回传的 vpnStatus 文本 */
  get vpnStatus(): any {
    const v = this.data['vpnStatus'];
    if (v == null) return null;
    const txt = (typeof v === 'object') ? (v.tex || '') : String(v);
    return {
      raw: txt,
      state: (txt.match(/VPN_STATE=(\w+)/) || [])[1] || 'off',
      tunIp: (txt.match(/TUN_IP=([^\n\r]*)/) || [])[1] || 'none',
      hasOvpn: /HAS_OPENVPN=yes/.test(txt),
      hasWg: /HAS_WG=yes/.test(txt),
      hasTun: /TUN_DEV=yes/.test(txt),
      confLines: parseInt((txt.match(/CONF_LINES=(\d+)/) || [])[1] || '0', 10),
      confType: (txt.match(/CONF_TYPE=(\w+)/) || [])[1] || 'none'
    };
  }

  get vpnOn(): boolean {
    const s = this.vpnStatus;
    return !!s && s.state === 'on';
  }

  get vpnStatusText(): string {
    const s = this.vpnStatus;
    if (!s) return '读取中…';
    if (s.state === 'on') return '已连接 · 隧道 ' + (s.tunIp !== 'none' ? s.tunIp : '');
    if (!s.hasOvpn && !s.hasWg) return '未安装客户端（仅可管理配置）';
    if (s.confLines === 0) return '未配置';
    return '未连接';
  }

  loadVpnStatus() {
    this.send({ cmd: 'vpn_status' });
    this.send({ cmd: 'vpn_config' });
    setTimeout(() => {
      const c = this.data['vpnConfig'];
      const txt = (c == null) ? '' : ((typeof c === 'object') ? (c.tex || '') : String(c));
      this.vpnConfText = txt
        .replace(/=+\s*VPN 配置\s*=+/, '')
        .replace('VPN_CONFIG_DONE', '')
        .trim();
    }, 2500);
  }

  toggleVpn(ev: any) {
    const on = ev.detail.checked;
    this.send({ cmd: on ? 'vpn_on' : 'vpn_off' },
      on ? '正在启动 VPN…' : '正在停止 VPN…');
    setTimeout(() => this.loadVpnStatus(), 4000);
  }

  saveVpnConfig() {
    const conf = (this.vpnConfText || '').trim();
    if (!conf) {
      this.toast.create({ message: '请粘贴配置内容', duration: 1800 }).then(t => t.present());
      return;
    }
    let b64 = '';
    try {
      b64 = btoa(unescape(encodeURIComponent(conf)));
    } catch (e) {
      b64 = btoa(conf);
    }
    this.send({ cmd: 'vpn_set', type: this.vpnType, conf: b64 }, '正在保存配置…');
    setTimeout(() => this.loadVpnStatus(), 2500);
  }

  async clearVpnConfig() {
    const a = await this.alert.create({
      header: '清除配置',
      message: '确定清除 VPN 配置？',
      buttons: [
        { text: '取消', role: 'cancel' },
        { text: '清除', handler: () => { this.send({ cmd: 'vpn_clear' }, '已清除'); setTimeout(() => this.loadVpnStatus(), 1500); } }
      ]
    });
    await a.present();
  }

  showVpnLog() {
    this.send({ cmd: 'vpn_log' }, '正在读取日志…');
    setTimeout(() => {
      const v = this.data['vpnLog'];
      const txt = (v == null) ? '(无日志)' : ((typeof v === 'object') ? (v.tex || '') : String(v));
      this.alert.create({
        header: 'VPN 日志',
        message: '<pre style="font-size:11px;white-space:pre-wrap;text-align:left">' + this.esc(txt) + '</pre>',
        buttons: ['关闭']
      }).then(a => a.present());
    }, 2500);
  }

  esc(s: string): string {
    return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  /** 手动刷新 */
  manualRefresh() {
    this.pull();
    this.toast.create({ message: '已请求刷新', duration: 1200 }).then(t => t.present());
  }

  /** 信号格数 */
  get sigLevel(): number {
    const v = parseInt(this.num('sig', '0'), 10);
    return isNaN(v) ? 0 : Math.min(4, Math.max(0, v));
  }

  /** 内存百分比 */
  get ramPct(): number {
    const v = parseInt(this.num('ramPct', '0'), 10);
    return isNaN(v) ? 0 : v;
  }

  /** 电量 */
  get battPct(): number {
    const v = parseInt(this.num('batt', '0'), 10);
    return isNaN(v) ? 0 : Math.min(100, Math.max(0, v));
  }

  /** 进度条颜色 */
  barColor(pct: number): string {
    if (pct >= 85) return 'danger';
    if (pct >= 60) return 'warning';
    return 'success';
  }
}
