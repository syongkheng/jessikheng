// Every photo is served from public/. Components pick them by position (the first two) or by `key`.
const files = [
  { local: "/background/DSC_6971.jpeg" },
  { local: "/background/Calendar.jpg" },
  { local:"/background/bride.png", key:"bride-kunming" },
  { local:"/background/groom.png", key:"groom-kunming" },
  { local:"/background/2016-j16.jpg", key:"2016-j16" },
  { local:"/background/2017-j17.jpg", key:"2017-j17" },
  { local:"/background/2018-bus.jpg", key:"2018-bus" },
  { local:"/background/d14.jpg", key:"2014-d14" },
  { local:"/background/2024.jpg", key:"2024-ring" },
  { local:"/background/2021.jpg", key:"2021-house-studio" },
  { local:"/background/2027.jpg", key:"2027-pws" },
];

export const photos = files.map((file, index) => ({
  id: index + 1,
  src: file.local,
  alt: `Jessi and Kheng photo ${index + 1}`,
  key: file.key ?? null,
}));
