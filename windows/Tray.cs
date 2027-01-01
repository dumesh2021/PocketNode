using System;
using System.IO;
using System.Windows.Forms;
using System.Diagnostics;
using System.Drawing;
using System.Threading;
using System.Text.RegularExpressions;
using Microsoft.Win32;
using System.Reflection;
[assembly:AssemblyVersion(ReleaseInfo.AssemblyVersion)]
[assembly:AssemblyProduct("Pocket Node")]
[assembly:AssemblyTitle("Pocket Node")]

class Tray : ApplicationContext {
 const string RunKey=@"Software\Microsoft\Windows\CurrentVersion\Run";
 readonly string command="\""+Application.ExecutablePath+"\" --background";
 readonly NotifyIcon icon=new NotifyIcon();
 readonly ToolStripMenuItem startup=new ToolStripMenuItem("Start at sign-in");
 readonly System.Windows.Forms.Timer poll=new System.Windows.Forms.Timer();
 readonly EventWaitHandle open;
 readonly Process node=new Process();
 DesktopWindow window;
 volatile string url, error;
 bool ending, show;
 int ticks;
 public Tray(bool background,EventWaitHandle signal){
  open=signal;
  show=!background;
  string nodePath=FindNode();
  if(nodePath==null)throw new Exception("Node.js 24.18 or newer is required. Install Node.js and reopen Pocket Node.");
  var menu=new ContextMenuStrip();
  menu.Items.Add("Open dashboard",null,(s,e)=>Open());
  startup.Checked=Enabled();
  startup.Click+=(s,e)=>ChangeStartup();
  menu.Items.Add(startup);
  menu.Items.Add(new ToolStripSeparator());
  menu.Items.Add("Exit Pocket Node",null,(s,e)=>Shutdown());
  icon.Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
  icon.Text="Pocket Node";
  icon.ContextMenuStrip=menu;
  icon.DoubleClick+=(s,e)=>Open();
  node.StartInfo=new ProcessStartInfo(nodePath,"desktop.mjs"){
   WorkingDirectory=AppDomain.CurrentDomain.BaseDirectory,UseShellExecute=false,
   CreateNoWindow=true,RedirectStandardOutput=true,RedirectStandardInput=true,RedirectStandardError=true
  };
  if(Requirements.IsPackaged()){
   node.StartInfo.EnvironmentVariables["POCKET_NODE_DATA"]=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"PocketNode","PocketNode-data");
  }
  node.OutputDataReceived+=(s,e)=>{
   if(e.Data!=null && Regex.IsMatch(e.Data,@"^Open http://127\.0\.0\.1:[0-9]{1,5}/[0-9a-f]{32}/$"))url=e.Data.Substring(5);
  };
  node.ErrorDataReceived+=(s,e)=>{
   if(e.Data!=null && e.Data.StartsWith("Startup failed:"))error=e.Data;
  };
  node.Start();
  node.BeginOutputReadLine();node.BeginErrorReadLine();
  icon.Visible=true;
  poll.Interval=250;poll.Tick+=(s,e)=>Tick();poll.Start();
 }
 static string FindNode(){return Requirements.FindNode();}
 void Tick(){
  if(ending)return;
  if(node.HasExited || (url==null && ++ticks>100)){
   poll.Stop();
   if(node.HasExited)node.WaitForExit();
   MessageBox.Show(error??"The monitor stopped. Check the Node.js installation and application files.","Pocket Node");
   Shutdown();return;
  }
  if(url!=null&&poll.Interval!=1000)poll.Interval=1000;
  if(open.WaitOne(0))show=true;
  if(show && url!=null)Open();
 }
 void Open(){
  if(url==null){show=true;return;}
  show=false;
  try{
   if(window==null||window.IsDisposed)window=new DesktopWindow(url,message=>{MessageBox.Show(message,"Pocket Node");Shutdown();});
   window.Reveal();
  }catch(Exception e){MessageBox.Show(e.Message,"Pocket Node");Shutdown();}
 }
 bool Enabled(){
  return (string)Registry.GetValue(@"HKEY_CURRENT_USER\"+RunKey,"Pocket Node","")==command;
 }
 void ChangeStartup(){
  try{
   using(var key=Registry.CurrentUser.CreateSubKey(RunKey)){
    if(Enabled())key.DeleteValue("Pocket Node",false);
    else key.SetValue("Pocket Node",command);
   }
   startup.Checked=Enabled();
  }catch(Exception e){MessageBox.Show(e.Message,"Pocket Node");}
 }
 void Shutdown(){
  if(ending)return;
  ending=true;poll.Stop();icon.Visible=false;icon.Dispose();
  if(window!=null&&!window.IsDisposed)window.ExitWindow();
  try{
   if(!node.HasExited){
    try{node.StandardInput.WriteLine("shutdown");}catch{}
    try{node.StandardInput.Close();}catch{}
    if(!node.WaitForExit(6500)){node.Kill();node.WaitForExit(2000);}
   }
  }catch{}finally{node.Dispose();ExitThread();}
 }
 [STAThread] static void Main(string[] args){
  if(Array.IndexOf(args,"--self-test")>=0){
   try{
    var file=FindNode();
    if(file==null){Environment.ExitCode=2;return;}
    using(var check=new Process()){
     check.StartInfo=new ProcessStartInfo(file,"desktop.mjs --self-test"){
      WorkingDirectory=AppDomain.CurrentDomain.BaseDirectory,UseShellExecute=false,CreateNoWindow=true,
      RedirectStandardOutput=true,RedirectStandardInput=true,RedirectStandardError=true
     };
     check.Start();
     if(!check.WaitForExit(12000)){check.Kill();Environment.ExitCode=3;return;}
     Environment.ExitCode=check.ExitCode==0 && check.StandardOutput.ReadToEnd().Contains("Desktop check passed")?0:4;
    }
   }catch{Environment.ExitCode=5;}
   return;
  }
  Application.EnableVisualStyles();
  bool first;
  using(var signal=new EventWaitHandle(false,EventResetMode.AutoReset,ReleaseInfo.SessionEvent,out first)){
   if(!first){signal.Set();return;}
   try{
    using(var lease=MaintenanceLease.TryAcquire()){
     if(lease==null)throw new IOException("Pocket Node maintenance is in progress.");
     var missing=Requirements.Missing();
     if(missing.Length>0)throw new IOException(String.Join("\n",missing));
     Application.Run(new Tray(Array.IndexOf(args,"--background")>=0,signal));
    }
   }
   catch(Exception e){MessageBox.Show(e.Message,"Pocket Node");}
  }
 }
}
