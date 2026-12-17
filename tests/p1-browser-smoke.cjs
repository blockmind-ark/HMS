const { PrismaClient } = require('@prisma/client');
const bcrypt=require('bcryptjs');
const crypto=require('node:crypto');
const puppeteer=require('puppeteer');
const dburl=process.env.DATABASE_URL||'';
if(!dburl.includes(':55440/')||!dburl.includes('hms_p1_test'))throw new Error('Disposable DB required');
const db=new PrismaClient();
const base='http://127.0.0.1:3104';
const cases=[['ADMIN','/admin'],['RECEPTIONIST','/receptionist'],['DOCTOR','/doctor'],['PHARMACIST','/pharmacist']];
const checks=[];
const status=(title,success,detail='')=>{checks.push(success);console.log((success?'PASS ':'FAIL ')+title+' '+detail)};
(async()=>{
 const browser=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 const users=[];
 try{
  for(const [role,route] of cases){
   const password=crypto.randomBytes(25).toString('base64url');
   const user=await db.user.create({data:{name:'Browser '+role,email:'p1browser-'+role.toLowerCase()+'-'+crypto.randomUUID().slice(0,8)+'@example.invalid',password:await bcrypt.hash(password,12),role}});
   users.push(user.id);
   const context=await browser.createBrowserContext();
   const page=await context.newPage();
   const errors=[];
   page.on('pageerror',err=>errors.push(err.message.slice(0,150)));
   await page.setViewport({width:1280,height:800});
   await page.goto(base+'/login',{waitUntil:'domcontentloaded',timeout:15000});
   await page.waitForSelector('#email',{timeout:15000});
   await page.type('#email',user.email);
   await page.type('#password',password);
   await Promise.all([page.click('button[type=submit]'),page.waitForFunction(expected=>location.pathname===expected,{timeout:20000},route).catch(()=>{})]);
   const desktopPath=new URL(page.url()).pathname;
   status(role+' browser login and route',desktopPath===route,desktopPath);
   const html=await page.evaluate(()=>document.body.innerText.length);
   status(role+' browser visible portal UI',html>250,'text length '+html);
   await page.setViewport({width:390,height:844,isMobile:true,hasTouch:true});
   await page.reload({waitUntil:'domcontentloaded',timeout:15000});
   const mobile=await page.evaluate(()=>({path:location.pathname,width:document.documentElement.scrollWidth}));
   status(role+' mobile portal route',mobile.path===route,'scroll width '+mobile.width);
   status(role+' unhandled browser exceptions',errors.length===0,'exceptions '+errors.length+' first '+(errors[0]||'none'));
   await context.close();
  }
 }finally{
  await browser.close();
  for(const id of users) await db.user.delete({where:{id}}).catch(()=>{});
  await db.$disconnect();
 }
 console.log('P1_BROWSER_SMOKE',checks.filter(Boolean).length+'/'+checks.length);
 if(checks.some(x=>!x))process.exitCode=1;
})().catch(err=>{console.error('BROWSER_TEST_FAILURE',err.message);process.exitCode=1});
