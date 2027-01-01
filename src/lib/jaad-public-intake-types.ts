export const intakeChannels = ['website','whatsapp','instagram','facebook','tiktok','linkedin','other'] as const;
export type IntakeKind = 'lead'|'booking';
export const intakeServices = ['Bike delivery','Car / van delivery','Truck / haulage','Road freight','Air freight','Sea freight','Other'] as const;
export function intakeChannel(value: unknown) {
  return typeof value==='string' && (intakeChannels as readonly string[]).includes(value) ? value : 'website';
}
export function shipmentMode(service:string) {
  return service==='Truck / haulage'?'Haulage':service==='Air freight'?'Air':service==='Sea freight'?'Sea':'Road';
}
const validDate=(s:string)=>/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
const validTime=(s:string)=>/^([01]\d|2[0-3]):[0-5]\d$/.test(s);
const phone=(s:string)=>s.replace(/[\s().-]/g,'');
export function validateIntake(kind: IntakeKind, source:unknown, input:unknown) {
  if ((kind!=='lead'&&kind!=='booking')||!input||typeof input!=='object'||Array.isArray(input)) throw Error('Invalid form.');
  const f=input as Record<string,unknown>;
  if(f.consent!=='yes')throw Error('Confirm that your contact details are accurate.');
  function field(name:string,max:number,required=false) {
    const v=f[name]; if(v!==undefined&&typeof v!=='string')throw Error('Invalid '+name.replaceAll('_',' ')+'.');
    const t=typeof v==='string'?v.trim():'';
    if(t.length>max||(required&&!t)||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(t))throw Error('Check '+name.replaceAll('_',' ')+'.');
    return t;
  }
  function numberField(name:string,required=false) {
    const v=phone(field(name,35,required));
    if(v&&!/^\+?\d{7,15}$/.test(v))throw Error('Enter a valid '+name.replaceAll('_',' ')+'.');
    return v;
  }
  const service=field('service',60,true);
  if(!(intakeServices as readonly string[]).includes(service))throw Error('Select a service.');
  const email=field('email',254);
  if(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw Error('Enter a valid email.');
  const common={channel:intakeChannel(source),service,type:shipmentMode(service),origin:field('origin',200,true),destination:field('destination',200,true),email};
  if(kind==='lead') return {...common,contact_name:field('contact_name',120,true),company:field('company',150),phone:numberField('phone',true),requirements:field('requirements',2000,true)};
  const pickup_date=field('pickup_date',10,true), pickup_time=field('pickup_time',5,true),delivery_date=field('delivery_date',10),delivery_time=field('delivery_time',5);
  const today=new Date(Date.now()+3600000).toISOString().slice(0,10);
  if(!validDate(pickup_date)||pickup_date<today||!validTime(pickup_time)||delivery_date&&!validDate(delivery_date)||delivery_time&&(!delivery_date||!validTime(delivery_time))||delivery_date&&(delivery_date<pickup_date||delivery_date===pickup_date&&delivery_time&&delivery_time<pickup_time))throw Error('Check your pickup and delivery dates and times.');
  const sender_phone=numberField('sender_phone',true), receiver_phone=numberField('receiver_phone',true);
  const sender_phone_2=numberField('sender_phone_2'),receiver_phone_2=numberField('receiver_phone_2');
  if(sender_phone_2===sender_phone||receiver_phone_2===receiver_phone)throw Error('The second phone number must be different from the first.');
  const value=field('declared_value',20);
  if(value&&!/^\d{1,12}(\.\d{1,2})?$/.test(value))throw Error('Enter a valid declared value.');
  if(!Array.isArray(f.cargo)||!f.cargo.length||f.cargo.length>20)throw Error('Enter between 1 and 20 cargo items.');
  const cargo=f.cargo.map(row=>{
    if(!row||typeof row!=='object'||Array.isArray(row))throw Error('Invalid cargo item.');
    const r=row as Record<string,unknown>; const description=typeof r.description==='string'?r.description.trim():'';
    const quantity=typeof r.quantity==='string'?r.quantity.trim():'';
    const gross_weight=typeof r.gross_weight==='string'?r.gross_weight.trim():'';
    if(!description||description.length>300||!/^\d{1,6}$/.test(quantity)||Number(quantity)<1||gross_weight&&!/^\d{1,8}(\.\d{1,3})?$/.test(gross_weight))throw Error('Check each cargo description, quantity and weight.');
    return {description,quantity,gross_weight,unit:'kg'};
  });
  return {...common,pickup_date,pickup_time,delivery_date:delivery_date||null,delivery_time:delivery_time||null,
    sender_name:field('sender_name',120,true),sender_phone,sender_phone_2:sender_phone_2||null,
    sender_address:field('sender_address',500,true),receiver_name:field('receiver_name',120,true),receiver_phone,receiver_phone_2:receiver_phone_2||null,
    receiver_address:field('receiver_address',500,true),weight:field('weight',60),declared_value:value?Number(value):0,notes:field('notes',1500),cargo};
}
