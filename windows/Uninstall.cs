using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using System.Reflection;
using System.Windows.Forms;
[assembly:AssemblyVersion(ReleaseInfo.AssemblyVersion)]
[assembly:AssemblyProduct("Pocket Node Uninstall")]
class Uninstall {
 [STAThread] static void Main(){
  Application.EnableVisualStyles();
  try{
   using(var lease=MaintenanceLease.TryAcquire()){
    if(lease==null)throw new IOException("Exit Pocket Node or wait for the other maintenance task.");
    InstallSupport.RequireStopped();
    var items=InstallSupport.InstalledManifest();
    // Check all paths before deleting any file.
    foreach(var item in items)InstallSupport.CheckedPath(InstallSupport.Target,item.Name);
    if(MessageBox.Show("Remove Pocket Node "+ReleaseInfo.Version+"?\n\nOnly matching installed files are removed. Databases, credentials, cloud files, modified files and other versions are kept.","Pocket Node Uninstall",MessageBoxButtons.OKCancel)!=DialogResult.OK)return;
    var preserved=new List<string>();var dirs=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    bool failed=false;
    foreach(var item in items){
     try{
      string path=InstallSupport.CheckedPath(InstallSupport.Target,item.Name);
      if(InstallSupport.Exists(path)){
       if(InstallSupport.Matches(path,item))File.Delete(path);else preserved.Add(item.Name);
      }
      for(string dir=Path.GetDirectoryName(path);!InstallSupport.Equal(dir,InstallSupport.Target);dir=Path.GetDirectoryName(dir))dirs.Add(dir);
     }catch{failed=true;preserved.Add(item.Name);}
    }
    foreach(string dir in dirs.OrderByDescending(x=>x.Length)){
     try{if(Directory.Exists(dir)){InstallSupport.NoReparse(dir);if(!Directory.EnumerateFileSystemEntries(dir).Any())Directory.Delete(dir,false);}}catch{failed=true;}
    }
    if(failed)throw new IOException("Some files could not be removed. Data is preserved; the uninstall registration remains for retry.");
    InstallSupport.RemoveRegistration(preserved);
    string marker=InstallSupport.CheckedPath(InstallSupport.Target,ReleaseInfo.ManifestName);
    if(Directory.EnumerateFileSystemEntries(InstallSupport.Target).All(x=>InstallSupport.Equal(x,marker))){
     File.Delete(marker);Directory.Delete(InstallSupport.Target,false);
    }
    string remaining=Directory.Exists(InstallSupport.Target)?"\n\nRemaining files: "+InstallSupport.Target:"";
    MessageBox.Show("App removed. Shared data and other versions were kept. The small maintenance helper remains."+remaining+(preserved.Count>0?"\n\nPreserved or skipped: "+preserved.Count+" item(s).":""),"Pocket Node Uninstall");
   }
  }catch(Exception e){Environment.ExitCode=1;MessageBox.Show(e.Message,"Pocket Node Uninstall");}
 }
}
