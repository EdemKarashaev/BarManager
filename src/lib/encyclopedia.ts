import { articleDetails } from './encyclopedia-details.ts';
import { techniqueArticles } from './encyclopedia-techniques.ts';
import { libraryLessons } from './encyclopedia-library-lessons.ts';
import { restaurantLessons } from './encyclopedia-restaurant-lessons.ts';
import { preparationLessons } from './encyclopedia-preparation-lessons.ts';
import { wineIceLessons } from './encyclopedia-wine-ice-lessons.ts';
import { decorateLesson } from './encyclopedia-visuals.ts';

export const categories = [
  { id: 'basics', title: 'Основы барного мастерства', icon: '🥄', description: 'Инвентарь, техники, лёд и баланс' },
  { id: 'spirits', title: 'Алкоголь от А до Я', icon: '🥃', description: 'Сырьё, стили и характер напитков' },
  { id: 'cocktails', title: 'Мир коктейлей', icon: '🍸', description: 'Классика и семейства коктейлей' },
  { id: 'lab', title: 'Барная лаборатория', icon: '🧪', description: 'Заготовки, инфузии и осветление' },
  { id: 'coffee', title: 'Кофе, чай и безалкогольные', icon: '☕', description: 'Экстракция, чай, лимонады' },
  { id: 'wine', title: 'Вино, пиво и сидр', icon: '🍷', description: 'Производство, стили и подача' },
  { id: 'service', title: 'Гостеприимство и продажи', icon: '🤝', description: 'Диалог с гостем и рекомендации' },
  { id: 'standards', title: 'Стандарты KETCH UP', icon: '📋', description: 'Качество, ТТК и маркировка' },
] as const;
export type CategoryId = typeof categories[number]['id'];
export type Level = 'Base' | 'Professional' | 'Expert';
type Book = { title: string; author: string };
const books = {
  technique: { title: 'The Bar Book', author: 'Jeffrey Morgenthaler' },
  codex: { title: 'Cocktail Codex', author: 'Alex Day, Nick Fauchald, David Kaplan' },
  science: { title: 'Liquid Intelligence', author: 'Dave Arnold' },
  manual: { title: 'Meehan’s Bartender Manual', author: 'Jim Meehan' },
  flavor: { title: 'The Flavor Bible', author: 'Karen Page, Andrew Dornenburg' },
  coffee: { title: 'The World Atlas of Coffee', author: 'James Hoffmann' },
} satisfies Record<string, Book>;
export type RecipeReference = { title: string; aliases?: readonly string[]; application: string };
export type LessonImage = 'shake' | 'ice' | 'garden' | 'aperitif' | 'infusion' | 'milk' | 'coffee' | 'wine' | 'measure' | 'citrus' | 'cordial' | 'glass' | 'hot' | 'station' | 'gin' | 'negroni' | 'fermentation' | 'guest' | 'espresso' | 'strain' | 'milk-foam' | 'syrup' | 'puree' | 'cold-coffee' | 'prep' | 'matcha' | 'wine-grapes' | 'wine-pairing' | 'wine-service' | 'ice-station' | 'ice-lab' | 'sparkling';
export type LessonVisual = {
  image: LessonImage; caption: string;
  detail?: { image: LessonImage; caption: string };
  cards: readonly { label: string; value: string; detail: string }[];
  flow: readonly string[];
};
export type Article = {
  id: string; category: CategoryId; title: string; level: Level; minutes: number;
  summary: string; sections: readonly { title: string; text: string }[];
  source: Book; sourceNote: string; quote?: { original: string; translation: string };
  recipes: readonly RecipeReference[];
  practice: string; errors: readonly string[]; visual?: LessonVisual;
};
const coreArticles: readonly Article[] = [
  {
    id: 'methods', category: 'basics', title: 'Shake, Stir и Build', level: 'Base', minutes: 4,
    summary: 'Почему способ смешивания меняет вкус, температуру и текстуру.',
    sections: [
      { title: 'Shake — взбивание со льдом', text: 'Шейк быстро охлаждает, разбавляет и аэрирует напиток. Его обычно используют для коктейлей с соками, пюре, сиропами и компонентами, которым требуется интенсивное смешивание.' },
      { title: 'Stir — перемешивание', text: 'Стир охлаждает и разбавляет, сохраняя гладкую, менее аэрированную текстуру. Подходит для прозрачных коктейлей на основе крепкого алкоголя, вермутов и биттеров.' },
      { title: 'Build — сборка в бокале', text: 'Компоненты соединяются в посуде подачи. Газированные ингредиенты обычно добавляют без интенсивного взбивания, чтобы сохранить пузырьки. Техника и лёд должны соответствовать действующей ТТК.' },
    ],
    source: books.technique, sourceNote: 'Основные техники смешивания и работа с барным инвентарём. Изложено своими словами.',
    recipes: [{ title: 'Негрони', application: 'Пример Stir.' }, { title: 'Личи Физ', application: 'Пример Shake по нашей ТТК.' }, { title: 'Босфорд тоник', application: 'Пример Build.' }, { title: 'Апероль', aliases: ['Апероль Шприц', 'Апероль Спритц'], application: 'Сборка и сохранение газа.' }],
    practice: 'Приготовь по ТТК один напиток методом Shake и один методом Stir. Сравни прозрачность и текстуру сразу после подачи.',
    errors: ['Использовать один метод для всех напитков.', 'Взбивать газированный компонент в закрытом шейкере.', 'Менять технологию без согласования с действующей ТТК.'],
  },
  {
    id: 'ice', category: 'basics', title: 'Лёд — полноценный ингредиент', level: 'Base', minutes: 4,
    summary: 'Температура, разбавление и влияние формы льда на подачу.',
    sections: [
      { title: 'Лёд и вода', text: 'Когда лёд тает, он забирает тепло и добавляет воду. Контролируемое разбавление входит в баланс коктейля: оно меняет концентрацию алкоголя, сахара и кислоты.' },
      { title: 'Форма имеет значение', text: 'При одинаковых условиях большая площадь поверхности ускоряет теплообмен. Краш, крупный куб и обычные кубики выполняют разные задачи в зависимости от метода, температуры и длительности подачи.' },
      { title: 'Контроль', text: 'Используй чистый пищевой лёд, не набирай его стеклом и учитывай воду на поверхности льда. Посуда, лёд и ингредиенты должны соответствовать ТТК.' },
    ],
    source: books.science, sourceNote: 'Издатель выделяет исследования охлаждения, температуры и состава коктейля.',
    recipes: [{ title: 'Негрони', application: 'Сравни лёд для смешивания и для подачи.' }, { title: 'Клубничная палома', application: 'Сравни охлаждение при шейке и подаче в хайболе.' }],
    practice: 'Сравни одинаковый объём воды с крупным кубом и крашем: наблюдай температуру и разбавление через одинаковое время.',
    errors: ['Использовать подтаявший лёд как сухой.', 'Хранить пищевой лёд рядом с загрязнёнными предметами.', 'Игнорировать разбавление.'],
  },
  {
    id: 'taste', category: 'basics', title: 'Баланс сладкого и кислого', level: 'Professional', minutes: 5,
    summary: 'Как оценивать кислотность, сладость, горечь и аромат в одном глотке.',
    sections: [
      { title: 'Баланс не равен равным граммовкам', text: 'Сладость и кислотность воспринимаются вместе. Сладкая основа, кислота и вода меняют интенсивность друг друга; один и тот же объём лимонного сока может давать разный результат из-за сырья.' },
      { title: 'Дегустация', text: 'Оцени сначала аромат, затем первый вкус, середину и послевкусие. Отдельно отметь сладость, кислотность, горечь, крепость и текстуру. Не подгоняй производственный рецепт без согласования.' },
    ],
    source: books.flavor, sourceNote: 'Сочетания продуктов и способы построения вкуса; практический комментарий адаптирован к бару.',
    recipes: [{ title: 'Клубничная палома', application: 'Оцени фруктовый профиль и баланс по ТТК.' }, { title: 'Манго-лайм', application: 'Фруктовая сладость и кислотность.' }, { title: 'Маракуйя Базилик', application: 'Сочетание фруктов и трав.' }, { title: 'Дынный дайкири', application: 'Исторический учебный пример.' }],
    practice: 'На учебной дегустации сравни образцы с разной концентрацией сахара и кислоты, не изменяя действующую ТТК для гостя.',
    errors: ['Считать кислый вкус показателем pH.', 'Исправлять дисбаланс только сахаром.', 'Оценивать вкус только по запаху.'],
  },
  {
    id: 'gin', category: 'spirits', title: 'Джин: можжевельник, цитрус и ботаника', level: 'Professional', minutes: 4,
    summary: 'От характера сырья к сочетаниям с базиликом, цитрусом и аперитивами.',
    sections: [
      { title: 'Откуда берётся аромат', text: 'Джин — крепкий спиртной напиток с характерным можжевеловым ароматом. Другие ботанические компоненты могут создавать цитрусовые, цветочные, пряные и травяные оттенки.' },
      { title: 'Роль в коктейле', text: 'С цитрусом джин часто раскрывает свежие ноты, а с вермутом и биттером — травяной, пряный характер. Состав и стиль конкретной бутылки уточняй по маркировке и спецификации.' },
    ],
    source: books.manual, sourceNote: 'Справочник по ингредиентам и спиртным напиткам; изложено своими словами.',
    recipes: [{ title: 'Джин барбарис п/ф', application: 'Вкусовая инфузия джина.' }, { title: 'Босфорд тоник', application: 'Сравни характер основы и тоника.' }, { title: 'Негрони', application: 'Сочетание джина, вермута и биттера.' }],
    practice: 'Опиши аромат используемого в ресторане джина тремя понятными гостю словами.',
    errors: ['Описывать все джины одинаково.', 'Путать крепость и ароматическую интенсивность.'],
  },
  {
    id: 'families', category: 'cocktails', title: 'Коктейльные семейства', level: 'Professional', minutes: 5,
    summary: 'Увидеть за десятками рецептов несколько принципов построения.',
    sections: [
      { title: 'От формулы к вариации', text: 'В Cocktail Codex авторы предлагают рассматривать коктейли через шесть шаблонов: Old Fashioned, Martini, Daiquiri, Sidecar, Whisky Highball и Flip. Это авторская система обучения, а не единственно возможная классификация.' },
      { title: 'Как применять', text: 'Сравни классический коктейль с вариацией: какие ингредиенты выполняют роль базы, сладости, кислоты, ароматического акцента и разбавления? Это помогает понять рецепт, не запоминая его механически.' },
    ],
    source: books.codex, sourceNote: 'Авторская формулировка из описания книги Death & Co. Далее — наш учебный комментарий.',
    quote: { original: 'There are only six cocktails.', translation: 'Существует всего шесть коктейлей. (Перевод наш.)' },
    recipes: [{ title: 'Май Тай', application: 'Сравни кислую, сладкую и крепкую части по ТТК.' }, { title: 'Клубничная палома', application: 'Соотнеси структуру с семействами highball и sour.' }, { title: 'Дынный дайкири', application: 'Исторический пример вариации Daiquiri.' }, { title: 'Негрони', application: 'Пример крепкого ароматического коктейля.' }],
    practice: 'Возьми две ТТК из списка и выдели функцию каждого компонента.',
    errors: ['Считать семейства жёсткими правилами.', 'Заменять активные ТТК теоретическими рецептами из книги.'],
  },
  {
    id: 'negroni', category: 'cocktails', title: 'Негрони: горечь, сладость и аромат', level: 'Base', minutes: 4,
    summary: 'Как объяснить гостю характер классического аперитивного коктейля.',
    sections: [
      { title: 'Структура', text: 'Классический Негрони строится на джине, сладком красном вермуте и горьком аперитиве. Смешивание со льдом связывает три ярких компонента в единый профиль.' },
      { title: 'Что рассказать гостю', text: 'Охарактеризуй напиток как насыщенный, травяной, горько-сладкий и крепкий. Не называй его сладким лимонадом и не обещай лёгкость только из-за апельсинового украшения.' },
    ],
    source: books.manual, sourceNote: 'Литература для изучения классических коктейлей и ингредиентов.',
    recipes: [{ title: 'Негрони', application: 'Классическая ТТК.' }, { title: 'Зимний Негрони', application: 'Сезонная вариация; доступна только при наличии в доступном каталоге.' }],
    practice: 'Подготовь одно предложение о Негрони для гостя, впервые пробующего горькие коктейли.',
    errors: ['Не учитывать разбавление.', 'Скрывать горечь и крепость в описании.', 'Заменять ингредиенты без согласования.'],
  },
  {
    id: 'milk-punch', category: 'lab', title: 'Milk Punch: искусство осветления', level: 'Expert', minutes: 5,
    summary: 'Что происходит с молочными белками и почему фильтрация меняет текстуру.',
    sections: [
      { title: 'Коагуляция', text: 'В кислой среде молочные белки могут объединяться в сгустки. При осветлении они образуют фильтрующий слой, который задерживает часть взвешенных частиц. Результат зависит от состава, температуры и процесса.' },
      { title: 'Фильтрация', text: 'Следуй порядку смешивания и фильтрации в утверждённой ТТК. Первые мутные порции могут потребовать повторного пропускания через сформировавшийся слой, если так предусмотрено технологией.' },
      { title: 'Аллергены и контроль', text: 'Прозрачный напиток на молочной основе нельзя считать свободным от молочных аллергенов. Маркировка и срок хранения устанавливаются утверждёнными нормами, не прозрачностью или наличием алкоголя.' },
    ],
    source: books.science, sourceNote: 'Книга рассматривает методы осветления и управление свойствами коктейля. Здесь приведено самостоятельное объяснение.',
    recipes: [{ title: 'Настойка Клубника МилкПанч', aliases: ['Клубника МилкПанч', 'Клубника Милк Панч', 'Клубничный милк панч', 'Клубника МилкПанч ПФ', 'Клубника МилкПанч П/Ф'], application: 'Наш пример молочного осветления.' }, { title: 'Лимонный флер', application: 'Пример подачи готовой осветлённой основы.' }],
    practice: 'Вместе со старшим барменом запиши наблюдения за помутнением и фильтрацией при приготовлении по ТТК.',
    errors: ['Разрушать сформировавшийся фильтрующий слой.', 'Определять срок годности по прозрачности.', 'Убирать информацию о молочном аллергене.'],
  },
  {
    id: 'infusions', category: 'lab', title: 'Настойки и инфузии', level: 'Professional', minutes: 5,
    summary: 'Как извлекать аромат из цедры, трав, фруктов и специй.',
    sections: [
      { title: 'Экстракция', text: 'Растворимость ароматических веществ зависит от растворителя, времени, температуры, размера частиц и самого сырья. Алкогольные и водные настои могут иметь разный профиль.' },
      { title: 'Стабильность', text: 'Фиксируй массу сырья, объём основы, время начала и окончания настаивания, выход и условия хранения. Не считай, что длительный настой всегда лучше: вместе с ароматом могут усиливаться нежелательные ноты.' },
    ],
    source: books.science, sourceNote: 'В книге рассматриваются инфузии и домашние барные заготовки.',
    recipes: [{ title: 'Настойка киви-щавель', application: 'Инфузия фруктов и последующее смешивание с другими компонентами.' }, { title: 'Настойка черная смородина-базилик', application: 'Ягодно-травяной профиль.' }, { title: 'Джин барбарис п/ф', application: 'Инфузия на основе джина.' }],
    practice: 'Сравни аромат двух утверждённых настоек и проверь их этикетки.',
    errors: ['Настаивать без контроля времени.', 'Менять сырьё без уточнения ТТК.', 'Считать наличие спирта гарантией неограниченного хранения.'],
  },
  {
    id: 'coffee', category: 'coffee', title: 'Кофе: путь от зерна до чашки', level: 'Base', minutes: 5,
    summary: 'Как помол, обжарка, вода и экстракция меняют вкус кофе.',
    sections: [
      { title: 'Зерно и обжарка', text: 'Регион, разновидность кофе, обработка и обжарка влияют на аромат и структуру вкуса. Название страны само по себе не гарантирует конкретный вкус.' },
      { title: 'Экстракция', text: 'Помол, количество кофе, температура воды, длительность и выход влияют на растворение веществ. Оцени вкус в комплексе, не делая вывод только по времени пролива.' },
      { title: 'Молочная текстура', text: 'Для молочных напитков важны однородность, температура и рецепт. Уточняй допустимые альтернативы и аллергены у гостя.' },
    ],
    source: books.coffee, sourceNote: 'Происхождение, обработка, обжарка и приготовление кофе.',
    recipes: [{ title: 'Эспрессо', application: 'Основная кофейная ТТК.' }, { title: 'Американо', application: 'Разница профиля после разбавления.' }, { title: 'Капучино средний/Капучино средний на альтернативном молоке', application: 'Эспрессо и молочная текстура.' }, { title: 'Раф в ассортименте', application: 'Вариации кофейного напитка.' }],
    practice: 'Проведи сенсорную оценку эспрессо вместе со старшим барменом по утверждённым параметрам станции.',
    errors: ['Менять сразу все параметры.', 'Путать горечь и крепость.', 'Игнорировать чистоту оборудования.'],
  },
  {
    id: 'carbonation', category: 'coffee', title: 'Лимонады и карбонизация', level: 'Professional', minutes: 4,
    summary: 'Свежесть, пузырьки и баланс безалкогольных напитков.',
    sections: [
      { title: 'Газ и температура', text: 'Углекислый газ лучше удерживается в холодной жидкости при достаточном давлении. Тёплая газировка и сильное перемешивание ускоряют потерю газа.' },
      { title: 'Сложный вкус без алкоголя', text: 'Фрукты, травы, чай, кислота, сахар и горечь позволяют построить интересный вкусовой профиль. Учитывай общий выход, лёд и количество газированной воды по ТТК.' },
    ],
    source: books.science, sourceNote: 'Книга посвящает внимание карбонизации и балансу напитков.',
    recipes: [{ title: 'Маракуйя Базилик', application: 'Травы, фруктовая основа и газ.' }, { title: 'Лимонад Мандарин-КремSoda', application: 'Наше зимнее сезонное предложение.' }, { title: 'Эспрессо-тоник', application: 'Сочетание кофе и газированного тоника.' }],
    practice: 'Сравни газированный напиток после аккуратного и интенсивного перемешивания.',
    errors: ['Взбивать газировку в закрытом шейкере.', 'Использовать тёплую газированную воду вместо предусмотренной ТТК.', 'Называть напиток безалкогольным, не проверив ингредиенты.'],
  },
  {
    id: 'fermentation', category: 'wine', title: 'Вино, пиво и сидр: три разных основы', level: 'Base', minutes: 4,
    summary: 'Что отличает напитки брожения и как объяснить это гостю.',
    sections: [
      { title: 'Сырьё', text: 'Вино традиционно получают брожением виноградного сырья, пиво — из зернового сусла, а сидр — из яблочного сока. Конкретный продукт может содержать дополнительные ингредиенты и отличаться технологией.' },
      { title: 'Вкус и подача', text: 'Оцени кислотность, сладость, горечь, аромат, тело и карбонизацию. Проверяй фактический стиль, крепость, состав и рекомендованную подачу по барной спецификации и этикетке.' },
    ],
    source: books.manual, sourceNote: 'Общий справочник по барным ингредиентам и напиткам; определения и учебный комментарий составлены самостоятельно.',
    recipes: [{ title: 'Апероль', aliases: ['Апероль Шприц', 'Апероль Спритц'], application: 'Игристое как компонент коктейля.' }, { title: 'Лимончелло спритц', application: 'Другой пример коктейля с игристым.' }],
    practice: 'Составь короткие описания двух фактических позиций пива или сидра из действующей барной карты.',
    errors: ['Путать стиль со страной производства.', 'Обещать отсутствие сахара или аллергенов без проверки.', 'Считать все игристые вина одинаковыми.'],
  },
  {
    id: 'guest', category: 'service', title: 'Как рекомендовать напиток гостю', level: 'Base', minutes: 4,
    summary: 'Три уточнения вместо перечисления всей барной карты.',
    sections: [
      { title: 'Узнай предпочтения', text: 'Спроси, хочется ли гостю чего-то освежающего, насыщенного или согревающего; какую сладость и горечь он предпочитает; нужен ли вариант без алкоголя. При необходимости уточни аллергии и ограничения.' },
      { title: 'Предложи понятный выбор', text: 'Назови одну или две подходящие позиции, опиши вкус обычными словами, укажи важные ингредиенты. Не дави на гостя и уважай отказ от алкоголя.' },
    ],
    source: books.manual, sourceNote: 'Профессиональная организация бара и работа с напитками; сценарий диалога разработан для KETCH UP.',
    recipes: [{ title: 'Негрони', application: 'Для предпочтения насыщенного и горько-сладкого профиля.' }, { title: 'Маракуйя Базилик', application: 'Пример освежающего профиля.' }, { title: 'Апероль горячий б.а.', application: 'Безалкогольное сезонное предложение; проверь состав.' }],
    practice: 'Разыграйте с коллегой диалог: гость любит кисло-сладкие напитки, но не хочет алкоголь.',
    errors: ['Рекомендовать не выяснив предпочтения.', 'Скрывать значимые ингредиенты.', 'Навязывать крепкие напитки.'],
  },
  {
    id: 'quality', category: 'standards', title: 'ТТК, маркировка и контроль качества', level: 'Base', minutes: 4,
    summary: 'Одинаковый результат на всех барных станциях сети.',
    sections: [
      { title: 'Технологическая карта', text: 'Действующая ТТК задаёт состав, количества, технологию и подачу. Если рецепт отсутствует, противоречив или сырьё недоступно, уточни решение у старшего бармена.' },
      { title: 'Заготовка и маркировка', text: 'Проверяй наименование, дату и время изготовления, установленный срок и условия хранения. Используй утверждённые нормы хранения в Bar Manager; учебная статья их не заменяет.' },
      { title: 'Обратная связь', text: 'Если обнаружена ошибка, сообщи ответственному сотруднику. Не изменяй технологию и срок хранения самостоятельно. Согласованные изменения должны появляться в актуальной карте.' },
    ],
    source: books.technique, sourceNote: 'Профессиональная техника — дополнительная литература; рабочие требования берутся из действующих внутренних ТТК и норм хранения.',
    recipes: [{ title: 'Настойка Клубника МилкПанч', aliases: ['Клубника МилкПанч', 'Клубника Милк Панч', 'Клубника МилкПанч ПФ', 'Клубника МилкПанч П/Ф'], application: 'Проверь актуальные параметры заготовки.' }, { title: 'Стандарты отдачи в посуде', application: 'Сверь правила подачи.' }, { title: 'Клубничная палома', application: 'Фото утверждённой подачи для визуального контроля.' }],
    practice: 'Проверь одну заготовку: название, этикетку, условия хранения и доступную ТТК.',
    errors: ['Использовать истёкший срок хранения.', 'Перемаркировывать без основания.', 'Заменять ТТК учебной статьёй.'],
  },
];
const revisions = new Map(libraryLessons.map(article => [article.id, article]));
const originalIds = new Set(coreArticles.map(article => article.id));
const revised = coreArticles.map(original => {
  const revision = revisions.get(original.id);
  if (!revision) return original;
  const recipeNames = new Set(revision.recipes.map(recipe => normalize(recipe.title)));
  return { ...revision, level: original.level,
    recipes: [...revision.recipes, ...original.recipes.filter(recipe => !recipeNames.has(normalize(recipe.title)))],
  };
});
export const articles: readonly Article[] = [
  ...revised, ...techniqueArticles, ...libraryLessons.filter(article => !originalIds.has(article.id)), ...restaurantLessons, ...preparationLessons, ...wineIceLessons,
].map(article => {
  const sections = [...article.sections, ...(article.visual ? [] : articleDetails[article.id] ?? [])];
  return decorateLesson({ ...article, sections,
    minutes: Math.max(5, Math.ceil(sections.map(section => section.text).join(' ').split(/\s+/).length / 120)),
  });
});
export type RecipeLink = {
  id: number; name: string | null; status: string; admin_only: boolean;
  archived_at: string | null; source_sheet?: string | null;
};
export function normalize(value: string) {
  return value.toLocaleLowerCase('ru').replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, '');
}
export function linkedRecipes(reference: RecipeReference, rows: readonly RecipeLink[]) {
  const aliases = new Set([reference.title, ...(reference.aliases ?? [])].map(normalize));
  return rows.filter(row => row.name && row.admin_only === false && !row.archived_at &&
    row.status === 'active' && aliases.has(normalize(row.name)));
}
export function searchArticles(query: string, category?: CategoryId, level?: Level) {
  const words = query.toLocaleLowerCase('ru').replace(/ё/g, 'е').trim().split(/\s+/).filter(Boolean);
  return articles.filter(article => {
    if (category && article.category !== category) return false;
    if (level && article.level !== level) return false;
    const corpus = [article.title, article.summary, article.source.title, article.source.author,
      ...article.sections.flatMap(section => [section.title, section.text]),
      ...article.recipes.flatMap(recipe => [recipe.title, ...(recipe.aliases ?? [])])]
      .join(' ').toLocaleLowerCase('ru').replace(/ё/g, 'е');
    return words.every(word => corpus.includes(word));
  });
}

