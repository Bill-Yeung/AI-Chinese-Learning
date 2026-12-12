// Chinese words for the COCO object classes YOLO can detect, keyed by the
// COCO label. "person" is left out on purpose: the learner is almost always
// in view, so 人 would keep replacing the object they are pointing at.
export const vocabulary = {
  // Kitchen & food
  cup: { hanzi: "杯子", pinyin: "bēizi", meaning: "cup" },
  bottle: { hanzi: "瓶子", pinyin: "píngzi", meaning: "bottle" },
  "wine glass": { hanzi: "酒杯", pinyin: "jiǔbēi", meaning: "wine glass" },
  fork: { hanzi: "叉子", pinyin: "chāzi", meaning: "fork" },
  knife: { hanzi: "刀", pinyin: "dāo", meaning: "knife" },
  spoon: { hanzi: "勺子", pinyin: "sháozi", meaning: "spoon" },
  bowl: { hanzi: "碗", pinyin: "wǎn", meaning: "bowl" },
  banana: { hanzi: "香蕉", pinyin: "xiāngjiāo", meaning: "banana" },
  apple: { hanzi: "苹果", pinyin: "píngguǒ", meaning: "apple" },
  orange: { hanzi: "橙子", pinyin: "chéngzi", meaning: "orange" },
  sandwich: { hanzi: "三明治", pinyin: "sānmíngzhì", meaning: "sandwich" },
  broccoli: { hanzi: "西兰花", pinyin: "xīlánhuā", meaning: "broccoli" },
  carrot: { hanzi: "胡萝卜", pinyin: "húluóbo", meaning: "carrot" },
  "hot dog": { hanzi: "热狗", pinyin: "règǒu", meaning: "hot dog" },
  pizza: { hanzi: "比萨", pinyin: "bǐsà", meaning: "pizza" },
  donut: { hanzi: "甜甜圈", pinyin: "tiántiánquān", meaning: "donut" },
  cake: { hanzi: "蛋糕", pinyin: "dàngāo", meaning: "cake" },
  microwave: { hanzi: "微波炉", pinyin: "wēibōlú", meaning: "microwave" },
  oven: { hanzi: "烤箱", pinyin: "kǎoxiāng", meaning: "oven" },
  toaster: { hanzi: "烤面包机", pinyin: "kǎo miànbāo jī", meaning: "toaster" },
  sink: { hanzi: "水槽", pinyin: "shuǐcáo", meaning: "sink" },
  refrigerator: { hanzi: "冰箱", pinyin: "bīngxiāng", meaning: "refrigerator" },

  // Furniture & home
  chair: { hanzi: "椅子", pinyin: "yǐzi", meaning: "chair" },
  couch: { hanzi: "沙发", pinyin: "shāfā", meaning: "sofa" },
  bed: { hanzi: "床", pinyin: "chuáng", meaning: "bed" },
  "dining table": { hanzi: "桌子", pinyin: "zhuōzi", meaning: "table" },
  toilet: { hanzi: "马桶", pinyin: "mǎtǒng", meaning: "toilet" },
  "potted plant": { hanzi: "盆栽", pinyin: "pénzāi", meaning: "potted plant" },
  vase: { hanzi: "花瓶", pinyin: "huāpíng", meaning: "vase" },
  clock: { hanzi: "钟", pinyin: "zhōng", meaning: "clock" },
  book: { hanzi: "书", pinyin: "shū", meaning: "book" },
  scissors: { hanzi: "剪刀", pinyin: "jiǎndāo", meaning: "scissors" },
  "teddy bear": { hanzi: "玩具熊", pinyin: "wánjùxióng", meaning: "teddy bear" },
  "hair drier": { hanzi: "吹风机", pinyin: "chuīfēngjī", meaning: "hair dryer" },
  toothbrush: { hanzi: "牙刷", pinyin: "yáshuā", meaning: "toothbrush" },

  // Electronics
  tv: { hanzi: "电视", pinyin: "diànshì", meaning: "TV" },
  laptop: { hanzi: "电脑", pinyin: "diànnǎo", meaning: "computer / laptop" },
  mouse: { hanzi: "鼠标", pinyin: "shǔbiāo", meaning: "computer mouse" },
  remote: { hanzi: "遥控器", pinyin: "yáokòngqì", meaning: "remote control" },
  keyboard: { hanzi: "键盘", pinyin: "jiànpán", meaning: "keyboard" },
  "cell phone": { hanzi: "手机", pinyin: "shǒujī", meaning: "mobile phone" },

  // Bags & clothing
  backpack: { hanzi: "背包", pinyin: "bēibāo", meaning: "backpack" },
  umbrella: { hanzi: "雨伞", pinyin: "yǔsǎn", meaning: "umbrella" },
  handbag: { hanzi: "手提包", pinyin: "shǒutíbāo", meaning: "handbag" },
  tie: { hanzi: "领带", pinyin: "lǐngdài", meaning: "tie" },
  suitcase: { hanzi: "行李箱", pinyin: "xínglixiāng", meaning: "suitcase" },

  // Sports & toys
  "sports ball": { hanzi: "球", pinyin: "qiú", meaning: "ball" },
  frisbee: { hanzi: "飞盘", pinyin: "fēipán", meaning: "frisbee" },
  kite: { hanzi: "风筝", pinyin: "fēngzheng", meaning: "kite" },
  skis: { hanzi: "滑雪板", pinyin: "huáxuěbǎn", meaning: "skis" },
  snowboard: { hanzi: "雪板", pinyin: "xuěbǎn", meaning: "snowboard" },
  "baseball bat": { hanzi: "球棒", pinyin: "qiúbàng", meaning: "baseball bat" },
  "baseball glove": { hanzi: "手套", pinyin: "shǒutào", meaning: "glove" },
  skateboard: { hanzi: "滑板", pinyin: "huábǎn", meaning: "skateboard" },
  surfboard: { hanzi: "冲浪板", pinyin: "chōnglàngbǎn", meaning: "surfboard" },
  "tennis racket": { hanzi: "网球拍", pinyin: "wǎngqiúpāi", meaning: "tennis racket" },

  // Animals
  bird: { hanzi: "鸟", pinyin: "niǎo", meaning: "bird" },
  cat: { hanzi: "猫", pinyin: "māo", meaning: "cat" },
  dog: { hanzi: "狗", pinyin: "gǒu", meaning: "dog" },
  horse: { hanzi: "马", pinyin: "mǎ", meaning: "horse" },
  sheep: { hanzi: "羊", pinyin: "yáng", meaning: "sheep" },
  cow: { hanzi: "牛", pinyin: "niú", meaning: "cow" },
  elephant: { hanzi: "大象", pinyin: "dàxiàng", meaning: "elephant" },
  bear: { hanzi: "熊", pinyin: "xióng", meaning: "bear" },
  zebra: { hanzi: "斑马", pinyin: "bānmǎ", meaning: "zebra" },
  giraffe: { hanzi: "长颈鹿", pinyin: "chángjǐnglù", meaning: "giraffe" },

  // Street & transport
  bicycle: { hanzi: "自行车", pinyin: "zìxíngchē", meaning: "bicycle" },
  car: { hanzi: "汽车", pinyin: "qìchē", meaning: "car" },
  motorcycle: { hanzi: "摩托车", pinyin: "mótuōchē", meaning: "motorcycle" },
  airplane: { hanzi: "飞机", pinyin: "fēijī", meaning: "airplane" },
  bus: { hanzi: "公交车", pinyin: "gōngjiāochē", meaning: "bus" },
  train: { hanzi: "火车", pinyin: "huǒchē", meaning: "train" },
  truck: { hanzi: "卡车", pinyin: "kǎchē", meaning: "truck" },
  boat: { hanzi: "船", pinyin: "chuán", meaning: "boat" },
  "traffic light": { hanzi: "红绿灯", pinyin: "hónglǜdēng", meaning: "traffic light" },
  "fire hydrant": { hanzi: "消防栓", pinyin: "xiāofángshuān", meaning: "fire hydrant" },
  "stop sign": { hanzi: "停车标志", pinyin: "tíngchē biāozhì", meaning: "stop sign" },
  "parking meter": { hanzi: "停车计时器", pinyin: "tíngchē jìshíqì", meaning: "parking meter" },
  bench: { hanzi: "长椅", pinyin: "chángyǐ", meaning: "bench" }
};
