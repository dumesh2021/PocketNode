#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use std::sync::Mutex;
use sysinfo::{System,Disks,Networks};
use serde_json::{json,Value};

struct Monitor { system:System, net:Networks }

#[tauri::command]
fn sample(state:tauri::State<'_,Mutex<Monitor>>) -> Result<Value,String> {
    let mut data=state.lock().map_err(|_|"Monitor unavailable".to_owned())?;
    data.system.refresh_cpu_all();
    data.system.refresh_memory();
    data.net.refresh(true);
    let s=&data.system;
    let disks=Disks::new_with_refreshed_list();
    let volumes:Vec<_>=disks.iter().filter(|d|d.total_space()>0).map(|d|
        json!({"name":d.mount_point().to_string_lossy(),"total":d.total_space(),"free":d.available_space()})
    ).collect();
    Ok(json!({
        "host":System::host_name(),"os":System::long_os_version(),"uptime":System::uptime(),
        "processor":s.cpus().first().map(|c|c.brand()),"cores":s.cpus().len(),
        "cpu":s.global_cpu_usage(),"total":s.total_memory(),"used":s.used_memory(),
        "rx":data.net.iter().map(|(_,i)|i.total_received()).sum::<u64>(),
        "tx":data.net.iter().map(|(_,i)|i.total_transmitted()).sum::<u64>(),
        "volumes":volumes
    }))
}

fn main(){
    let monitor=Monitor{system:System::new_all(),net:Networks::new_with_refreshed_list()};
    tauri::Builder::default().manage(Mutex::new(monitor))
        .invoke_handler(tauri::generate_handler![sample])
        .run(tauri::generate_context!()).expect("Pocket Node failed to launch");
}
