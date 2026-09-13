const express=require("express");
const path=require("path");
const fs=require("fs");
const crypto=require("crypto");
const multer=require("multer");

const app=express();
const ROOT=__dirname;
const DATA=path.join(ROOT,"data","content.json");
const UPLOADS=path.join(ROOT,"uploads");
const PORT=process.env.PORT||3000;
const LOGIN=process.env.ADMIN_LOGIN||"Yang Kenov";
const PASS=process.env.ADMIN_PASSWORD||"yangkenov";

fs.mkdirSync(path.dirname(DATA),{recursive:true});
fs.mkdirSync(UPLOADS,{recursive:true});

const readRaw=()=>JSON.parse(fs.readFileSync(DATA,"utf8"));

const AUDIO_EXTS=new Set([".mp3",".wav",".m4a",".aac",".ogg",".flac",".webm"]);
const IMAGE_EXTS=[".jpg",".jpeg",".png",".webp",".gif"];

function normalizeName(s){
  return String(s||"")
    .toLowerCase()
    .replace(/\.[^.]+$/,"")
    .replace(/[\s_-]+/g,"")
    .replace(/[()[\]{}]/g,"");
}

function findCoverForAudio(filename){
  const stem=path.basename(filename,path.extname(filename));
  let files=[];
  try{files=fs.readdirSync(UPLOADS,{withFileTypes:true}).filter(x=>x.isFile());}catch{return ""}

  const candidates=[
    stem,
    stem+"-cover",
    stem+"_cover",
    stem+" cover"
  ];

  for(const candidate of candidates){
    const n=normalizeName(candidate);
    const hit=files.find(f=>IMAGE_EXTS.includes(path.extname(f.name).toLowerCase()) &&
      normalizeName(path.basename(f.name,path.extname(f.name)))===n);
    if(hit)return "/uploads/"+hit.name;
  }

  return "";
}

function titleFromFilename(filename){
  let title=path.basename(filename,path.extname(filename));
  // Multer uploads made by this project have: timestamp-randomhex-original.ext
  title=title.replace(/^\d{10,}-[a-f0-9]{10}_?/i,"");
  return title.replace(/[_-]+/g," ").replace(/\s+/g," ").trim()||"Без названия";
}

function syncUploadsToContent(content){
  content.tracks=Array.isArray(content.tracks)?content.tracks:[];
  const known=new Set(
    content.tracks
      .map(t=>String(t.src||"").replace(/^\/uploads\//,""))
      .filter(Boolean)
  );

  let files=[];
  try{
    files=fs.readdirSync(UPLOADS,{withFileTypes:true})
      .filter(x=>x.isFile() && AUDIO_EXTS.has(path.extname(x.name).toLowerCase()))
      .map(x=>x.name);
  }catch{}

  const added=[];
  for(const filename of files){
    if(known.has(filename))continue;

    const track={
      id:uid(),
      title:titleFromFilename(filename),
      artist:"Yang Kenov",
      album:"",
      src:"/uploads/"+filename,
      cover:findCoverForAudio(filename),
      builtin:false
    };

    content.tracks.push(track);
    known.add(filename);
    added.push(track);
  }

  if(added.length)write(content);
  return added;
}

const read=()=>{
  const content=readRaw();
  syncUploadsToContent(content);
  return content;
};
const write=x=>fs.writeFileSync(DATA,JSON.stringify(x,null,2),"utf8");
const uid=()=>crypto.randomBytes(8).toString("hex");
const tokens=new Set();

app.use(express.json({limit:"20mb"}));
app.use(express.urlencoded({extended:true}));
app.use(express.static(ROOT,{index:false}));
app.use("/uploads",express.static(UPLOADS));

app.get("/",(req,res)=>res.sendFile(path.join(ROOT,"index.html")));
app.get("/admin",(req,res)=>res.sendFile(path.join(ROOT,"admin.html")));
app.get("/api/content",(req,res)=>res.json(read()));
app.get("/api/health",(req,res)=>res.json({ok:true}));

app.post("/api/admin/login",(req,res)=>{
  if(req.body?.login!==LOGIN || req.body?.password!==PASS)return res.status(401).json({error:"Неверный логин или пароль"});
  const token=crypto.randomBytes(32).toString("hex");
  tokens.add(token);
  res.json({token});
});

function auth(req,res,next){
  const token=(req.headers.authorization||"").replace(/^Bearer /,"");
  if(!tokens.has(token))return res.status(401).json({error:"Требуется вход"});
  next();
}

const storage=multer.diskStorage({
  destination:(req,file,cb)=>cb(null,UPLOADS),
  filename:(req,file,cb)=>cb(null,Date.now()+"-"+crypto.randomBytes(5).toString("hex")+path.extname(file.originalname).toLowerCase())
});
const upload=multer({storage,limits:{fileSize:500*1024*1024}});

function removeUpload(p){
  if(!p||typeof p!=="string"||!p.startsWith("/uploads/"))return;
  try{fs.unlinkSync(path.join(ROOT,p));}catch{}
}

app.post("/api/admin/sync-uploads",auth,(req,res)=>{
  const c=readRaw();
  const added=syncUploadsToContent(c);
  res.json({ok:true,added:added.length,tracks:added});
});

app.get("/api/admin/content",auth,(req,res)=>res.json(read()));

// Add track
app.post("/api/admin/tracks",auth,upload.fields([{name:"audio",maxCount:1},{name:"cover",maxCount:1}]),(req,res)=>{
  if(!req.files?.audio?.[0])return res.status(400).json({error:"Нужен аудиофайл"});
  const c=read(),a=req.files.audio[0],cv=req.files.cover?.[0];
  const t={
    id:uid(),
    title:req.body.title||"Без названия",
    artist:req.body.artist||"Yang Kenov",
    album:req.body.album||"",
    src:"/uploads/"+a.filename,
    cover:cv?"/uploads/"+cv.filename:"",
    builtin:false
  };
  c.tracks=c.tracks||[];
  c.tracks.push(t); write(c); res.json(t);
});

// Edit track. Audio/cover are optional: leave empty to keep current files.
app.put("/api/admin/tracks/:id",auth,upload.fields([{name:"audio",maxCount:1},{name:"cover",maxCount:1}]),(req,res)=>{
  const c=read(),t=(c.tracks||[]).find(x=>x.id===req.params.id);
  if(!t)return res.status(404).json({error:"Трек не найден"});
  t.title=req.body.title??t.title;
  t.artist=req.body.artist??t.artist;
  t.album=req.body.album??t.album;
  if(req.files?.audio?.[0]){
    removeUpload(t.src);
    t.src="/uploads/"+req.files.audio[0].filename;
  }
  if(req.files?.cover?.[0]){
    removeUpload(t.cover);
    t.cover="/uploads/"+req.files.cover[0].filename;
  }
  write(c);res.json(t);
});

app.delete("/api/admin/tracks/:id",auth,(req,res)=>{
  const c=read(),i=(c.tracks||[]).findIndex(x=>x.id===req.params.id);
  if(i<0)return res.status(404).json({error:"Трек не найден"});
  const t=c.tracks[i];
  removeUpload(t.src);removeUpload(t.cover);
  c.tracks.splice(i,1);write(c);res.json({ok:true});
});

// Add video
app.post("/api/admin/videos",auth,(req,res)=>{
  const c=read(),x=String(req.body.youtube||"").trim();
  const m=x.match(/(?:v=|youtu\.be\/|embed\/|shorts\/)([A-Za-z0-9_-]{6,})/);
  const id=m?m[1]:x;
  if(!id)return res.status(400).json({error:"Укажи YouTube ID или ссылку"});
  const v={id:uid(),youtubeId:id,title:req.body.title||"Видео"};
  c.videos=c.videos||[];c.videos.push(v);write(c);res.json(v);
});

app.put("/api/admin/videos/:id",auth,(req,res)=>{
  const c=read(),v=(c.videos||[]).find(x=>x.id===req.params.id);
  if(!v)return res.status(404).json({error:"Видео не найдено"});
  if(req.body.title!==undefined)v.title=req.body.title;
  if(req.body.youtube!==undefined){
    const x=String(req.body.youtube).trim();
    const m=x.match(/(?:v=|youtu\.be\/|embed\/|shorts\/)([A-Za-z0-9_-]{6,})/);
    v.youtubeId=m?m[1]:x;
  }
  write(c);res.json(v);
});

app.delete("/api/admin/videos/:id",auth,(req,res)=>{
  const c=read(),i=(c.videos||[]).findIndex(x=>x.id===req.params.id);
  if(i<0)return res.status(404).json({error:"Видео не найдено"});
  c.videos.splice(i,1);write(c);res.json({ok:true});
});

// Photos
app.post("/api/admin/photos",auth,upload.single("photo"),(req,res)=>{
  if(!req.file)return res.status(400).json({error:"Нужна фотография"});
  const c=read();c.photos=c.photos||[];
  const p={id:uid(),src:"/uploads/"+req.file.filename,title:req.body.title||""};
  c.photos.push(p);write(c);res.json(p);
});
app.put("/api/admin/photos/:id",auth,upload.single("photo"),(req,res)=>{
  const c=read(),p=(c.photos||[]).find(x=>x.id===req.params.id);
  if(!p)return res.status(404).json({error:"Фото не найдено"});
  if(req.body.title!==undefined)p.title=req.body.title;
  if(req.file){removeUpload(p.src);p.src="/uploads/"+req.file.filename;}
  write(c);res.json(p);
});
app.delete("/api/admin/photos/:id",auth,(req,res)=>{
  const c=read(),i=(c.photos||[]).findIndex(x=>x.id===req.params.id);
  if(i<0)return res.status(404).json({error:"Фото не найдено"});
  removeUpload(c.photos[i].src);c.photos.splice(i,1);write(c);res.json({ok:true});
});

// Site text/social settings
app.put("/api/admin/site",auth,(req,res)=>{
  const c=read();c.site={...(c.site||{}),...req.body};write(c);res.json(c.site);
});

try{
  const startupContent=readRaw();
  const added=syncUploadsToContent(startupContent);
  if(added.length)console.log(`Imported ${added.length} audio file(s) from uploads.`);
}catch(err){
  console.error("Uploads sync error:",err.message);
}



// AI image generation/editing via OpenAI GPT Image.
// GigaChat remains available for the text assistant; GPT Image is used for photos.
const https=require("https");
const {URL}=require("url");

function httpRequest(url,options={},body=null){
  return new Promise((resolve,reject)=>{
    const u=new URL(url);
    const requestOptions={...options};
    requestOptions.protocol="https:";
    requestOptions.hostname=u.hostname;
    requestOptions.port=Number(u.port||443);
    requestOptions.path=u.pathname+(u.search||"");
    requestOptions.servername=u.hostname;
    requestOptions.family=4;
    requestOptions.agent=options.agent||new https.Agent({rejectUnauthorized:false});
    requestOptions.headers={...(options.headers||{})};
    const req=https.request(requestOptions,res=>{
      const chunks=[];
      res.on("data",c=>chunks.push(c));
      res.on("end",()=>resolve({status:res.statusCode||0,headers:res.headers,body:Buffer.concat(chunks)}));
    });
    req.setTimeout(Number(process.env.AI_TIMEOUT_MS||120000),()=>req.destroy(new Error("AI connection timeout")));
    req.on("error",reject);
    if(body!==null)req.write(body);
    req.end();
  });
}

let gigaToken="";
let gigaTokenExpiresAt=0;

async function getGigaToken(){
  const key=process.env.GIGACHAT_AUTH_KEY;
  if(!key)throw new Error("Не задан GIGACHAT_AUTH_KEY.");
  if(gigaToken && Date.now()<gigaTokenExpiresAt-60000)return gigaToken;
  const form="scope=GIGACHAT_API_PERS";
  const r=await httpRequest("https://ngw.devices.sberbank.ru:9443/api/v2/oauth",{
    method:"POST",
    headers:{"Content-Type":"application/x-www-form-urlencoded","Accept":"application/json","RqUID":crypto.randomUUID(),"Authorization":"Basic "+key,"Content-Length":Buffer.byteLength(form)},
    agent:new https.Agent({rejectUnauthorized:false})
  },form);
  if(r.status<200||r.status>=300){let detail=r.body.toString("utf8");try{detail=JSON.parse(detail).message||detail}catch{}throw new Error(`GigaChat авторизация: HTTP ${r.status}. ${detail}`)}
  const data=JSON.parse(r.body.toString("utf8"));
  gigaToken=data.access_token;
  gigaTokenExpiresAt=(data.expires_at?Number(data.expires_at)*1000:Date.now()+25*60*1000);
  return gigaToken;
}

async function gigaChat(messages){
  const token=await getGigaToken();
  const payload=JSON.stringify({model:process.env.GIGACHAT_MODEL||"GigaChat-3-Ultra",messages,stream:false});
  const r=await httpRequest("https://api.giga.chat/v1/chat/completions",{method:"POST",headers:{"Content-Type":"application/json","Accept":"application/json","Authorization":"Bearer "+token,"Content-Length":Buffer.byteLength(payload)}},payload);
  if(r.status<200||r.status>=300){let detail=r.body.toString("utf8");try{const j=JSON.parse(detail);detail=j.message||j.error?.message||detail}catch{}throw new Error(`GigaChat: HTTP ${r.status}. ${detail}`)}
  return JSON.parse(r.body.toString("utf8"));
}

function parseDataImage(dataUrl){
  const m=String(dataUrl||"").match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/i);
  if(!m)throw new Error("Поддерживаются JPG, PNG и WEBP.");
  const mime=m[1].toLowerCase();
  const ext={"image/jpeg":"jpg","image/png":"png","image/webp":"webp"}[mime]||"jpg";
  const raw=Buffer.from(m[2],"base64");
  if(raw.length>20*1024*1024)throw new Error("Фото слишком большое. Максимум 20 МБ.");
  return {mime,ext,raw};
}

function openAIError(r){
  let detail=r.body.toString("utf8");
  try{const j=JSON.parse(detail);detail=j.error?.message||j.message||detail}catch{}
  return `OpenAI: HTTP ${r.status}. ${detail}`;
}

async function openAIImage({prompt,imageData,size="auto"}){
  const key=process.env.OPENAI_API_KEY;
  if(!key)throw new Error("Не задан OPENAI_API_KEY. Для AI Фото нужен API-ключ OpenAI.");
  if(imageData){
    const {mime,ext,raw}=parseDataImage(imageData);
    const boundary="----YangKenovOpenAI"+crypto.randomBytes(12).toString("hex");
    const parts=[];
    const field=(name,value)=>Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`);
    parts.push(field("model",process.env.OPENAI_IMAGE_MODEL||"gpt-image-1"));
    parts.push(field("prompt",prompt));
    parts.push(field("size",size==="16:9"?"1536x1024":size==="9:16"?"1024x1536":"auto"));
    parts.push(field("quality",process.env.OPENAI_IMAGE_QUALITY||"high"));
    parts.push(field("input_fidelity","high"));
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="image"; filename="input.${ext}"\r\nContent-Type: ${mime}\r\n\r\n`));
    parts.push(raw);
    parts.push(Buffer.from(`\r\n--${boundary}--\r\n`));
    const body=Buffer.concat(parts);
    const r=await httpRequest("https://api.openai.com/v1/images/edits",{method:"POST",headers:{"Authorization":"Bearer "+key,"Content-Type":`multipart/form-data; boundary=${boundary}`,"Content-Length":body.length}},body);
    if(r.status<200||r.status>=300)throw new Error(openAIError(r));
    const j=JSON.parse(r.body.toString("utf8"));
    const b64=j?.data?.[0]?.b64_json;
    if(!b64)throw new Error("OpenAI не вернул отредактированное изображение.");
    const filename=`gpt-image-edit-${Date.now()}-${crypto.randomBytes(4).toString("hex")}.png`;
    fs.writeFileSync(path.join(UPLOADS,filename),Buffer.from(b64,"base64"));
    return "/uploads/"+filename;
  }
  const payload=JSON.stringify({model:process.env.OPENAI_IMAGE_MODEL||"gpt-image-1",prompt,size:size==="16:9"?"1536x1024":size==="9:16"?"1024x1536":"1024x1024",quality:process.env.OPENAI_IMAGE_QUALITY||"high"});
  const r=await httpRequest("https://api.openai.com/v1/images/generations",{method:"POST",headers:{"Authorization":"Bearer "+key,"Content-Type":"application/json","Content-Length":Buffer.byteLength(payload)}},payload);
  if(r.status<200||r.status>=300)throw new Error(openAIError(r));
  const j=JSON.parse(r.body.toString("utf8"));
  const b64=j?.data?.[0]?.b64_json;
  if(!b64)throw new Error("OpenAI не вернул изображение.");
  const filename=`gpt-image-${Date.now()}-${crypto.randomBytes(4).toString("hex")}.png`;
  fs.writeFileSync(path.join(UPLOADS,filename),Buffer.from(b64,"base64"));
  return "/uploads/"+filename;
}

app.get("/api/ai/health",(req,res)=>res.json({ok:!!process.env.OPENAI_API_KEY,model:process.env.OPENAI_IMAGE_MODEL||"gpt-image-1",provider:"OpenAI GPT Image",chat:!!process.env.GIGACHAT_AUTH_KEY}));


app.post("/api/chat",async(req,res)=>{
  try{
    const incoming=Array.isArray(req.body?.messages)?req.body.messages:[];
    const messages=incoming.filter(m=>m&&["user","assistant","system"].includes(m.role)&&typeof m.content==="string").slice(-20);
    const wantsImage=!!req.body?.generateImage;
    if(wantsImage){
      const prompt=String(req.body?.imagePrompt||messages[messages.length-1]?.content||"").trim();
      if(!prompt)return res.status(400).json({error:"Напиши, что нужно сделать с изображением."});
      const imageUrl=await openAIImage({prompt,imageData:req.body?.imageData||"",size:String(req.body?.ratio||"1:1")});
      return res.json({ok:true,text:req.body?.imageData?"Готово — исходное фото отредактировано, а не пересоздано целиком.":"Готово — изображение создано.",image:imageUrl});
    }
    if(!messages.length)return res.status(400).json({error:"Нет сообщения"});
    if(messages[0]?.role!=="system")messages.unshift({role:"system",content:"Ты полезный универсальный ИИ-ассистент. Отвечай ясно, по делу и на русском, если пользователь пишет по-русски."});
    const data=await gigaChat(messages);
    res.json({ok:true,text:data?.choices?.[0]?.message?.content||"Не удалось получить ответ."});
  }catch(err){
    console.error("AI error:",err);
    res.status(500).json({error:err.message||"Ошибка ИИ"});
  }
});

app.listen(PORT,()=>console.log(`Yang Kenov site: http://localhost:${PORT}`));
