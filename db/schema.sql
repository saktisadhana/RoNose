CREATE TABLE IF NOT EXISTS readings (
  time TEXT NOT NULL,
  device TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('demo','device')),
  status TEXT CHECK (status IN ('Segar','Waspada','Berjamur')),
  mq3 INTEGER CHECK (mq3 >= 0),
  mq2 INTEGER CHECK (mq2 >= 0),
  mq4 INTEGER CHECK (mq4 >= 0),
  mq5 INTEGER CHECK (mq5 >= 0),
  mq8 INTEGER CHECK (mq8 >= 0),
  mq9 INTEGER CHECK (mq9 >= 0),
  PRIMARY KEY (source, time, device)
) STRICT;

CREATE TABLE IF NOT EXISTS baselines (
  source TEXT NOT NULL CHECK (source IN ('demo','device')),
  device TEXT NOT NULL,
  mq3 INTEGER NOT NULL,
  mq2 INTEGER NOT NULL,
  mq4 INTEGER NOT NULL,
  mq5 INTEGER NOT NULL,
  mq8 INTEGER NOT NULL,
  mq9 INTEGER NOT NULL,
  PRIMARY KEY (source, device)
) STRICT;

CREATE TABLE IF NOT EXISTS device_reading_details (
  time TEXT NOT NULL,
  device TEXT NOT NULL,
  unit TEXT NOT NULL CHECK (unit IN ('ADC','mV')),
  phase TEXT CHECK (phase IN ('SAMPLING','PURGE')),
  session INTEGER,
  condition TEXT,
  trial INTEGER,
  elapsed INTEGER,
  PRIMARY KEY (time, device)
) STRICT;

CREATE TABLE IF NOT EXISTS reading_samples (
  time TEXT NOT NULL,
  device TEXT NOT NULL,
  sampleId TEXT NOT NULL,
  breadType TEXT,
  storageDays REAL CHECK (storageDays >= 0),
  PRIMARY KEY (time, device),
  FOREIGN KEY (time, device) REFERENCES device_reading_details (time, device)
) STRICT;
