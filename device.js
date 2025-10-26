if (!global.logger) {
    global.logger = {
        log: (level, data) => {
            console.log(`[${level.toUpperCase()}] ${data.message || data}`);
        }
    };
}

const { logger } = global;

/* function for convert system values to Yandex (depends of capability or property type) */
function convertToYandexValue(val, actType) {
    switch (actType) {
        case 'range':
        case 'float': {
            if (val == undefined) return 0.0;
            try {
                const value = parseFloat(val);
                return isNaN(value) ? 0.0 : value;
            } catch (e) {
                logger.log('error', { message: `Can't parse to float: ${val}` });
                return 0.0;
            }
        }
        case 'toggle':
        case 'on_off': {
            if (val == undefined) return false;
            return ['true', 'on', '1'].includes(String(val).toLowerCase());
        }
        default:
            return val;
    }
}

class Device {
    constructor(options) {
        const id = global.devices.length;
        this.data = {
            id: options.id || String(id),
            name: options.name || 'Без названия',
            description: options.description || '',
            room: options.room || '',
            type: options.type || 'devices.types.light',
            custom_data: {
                mqtt: options.mqtt || [],
                valueMapping: options.valueMapping || [],
            },
            capabilities: (options.capabilities || []).map(c =>
                Object.assign({}, c, { state: c.state == undefined ? this.initState(c) : c.state })
            ),
            properties: (options.properties || []).map(p =>
                Object.assign({}, p, { state: p.state == undefined ? this.initState(p) : p.state })
            ),
        };
        this.meta = { allowedUsers: options.allowedUsers || ['1'] };
    }

    initState(cp) {
        const { type, parameters } = cp;
        const actType = String(type).split('.')[2];

        switch (actType) {
            case 'float': return { instance: parameters.instance, value: 0 };
            case 'on_off': return { instance: 'on', value: false };
            case 'mode': return { instance: parameters.instance, value: parameters.modes && parameters.modes[0] ? parameters.modes[0].value : undefined };
            case 'range': return { instance: parameters.instance, value: parameters.range && parameters.range.min !== undefined ? parameters.range.min : 0 };
            case 'toggle': return { instance: parameters.instance, value: false };
            case 'event': return { instance: parameters.instance, value: undefined };
            default:
                logger.log('error', { message: `Unsupported capability type: ${type}` });
                return undefined;
        }
    }

    findCapability(type, instance) {
        const { capabilities } = this.data;
        if (instance != undefined)
            return capabilities.find(c => c.type === type && c.state && c.state.instance === instance);
        return capabilities.find(c => c.type === type);
    }

    findProperty(type, instance) {
        const { properties } = this.data;
        if (instance != undefined)
            return properties.find(p => p.type === type && p.state && p.state.instance === instance);
        return properties.find(p => p.type === type);
    }

    findTopicByInstance(instance) {
        const topicEntry = this.data.custom_data.mqtt.find(i => i.instance === instance);
        return topicEntry ? topicEntry.set : undefined;
    }

    getMappedValue(val, actType, y2m) {
        const map = this.data.custom_data.valueMapping.find(m => m.type == actType);
        if (map == undefined) return val;
        let from, to;
        if (y2m == true) [from, to] = map.mapping;
        else [to, from] = map.mapping;
        const mappedValue = to[from.indexOf(val)];
        return mappedValue != undefined ? mappedValue : val;
    }

    getInfo() {
        const { id, name, description, room, type, capabilities, properties } = this.data;
        return { id, name, description, room, type, capabilities, properties };
    }

    getState() {
        const { id, capabilities, properties } = this.data;
        const device = {
            id,
            capabilities: capabilities.filter(c => c.retrievable === true)
                .map(c => ({ type: c.type, state: c.state })) || [],
            properties: properties.filter(p => p.retrievable === true)
                .map(p => ({ type: p.type, state: p.state })) || [],
        };
        return device;
    }

    setCapabilityState(val, type, instance) {
        const { id } = this.data;
        const actType = String(type).split('.')[2];
        const value = this.getMappedValue(val, actType, true);
        try {
            const capability = this.findCapability(type, instance);
            if (capability == undefined)
                throw new Error(`Can't find capability '${type}' in device '${id}'`);
            capability.state.value = convertToYandexValue(value, actType);
            const topic = this.findTopicByInstance(instance);
            if (!topic)
                throw new Error(`Can't find set topic for '${type}' in device '${id}'`);
            const message = `${value}`;
            global.mqttClient.publish(topic, message, {}, err => {
                if (err) logger.log('error', { message: `MQTT publish failed for ${topic}: ${err}` });
                else {
                    logger.log('info', { message: `Published to ${topic}: ${message}` });
                    this.updateState(value, instance);
                }
            });
        } catch (e) {
            logger.log('error', { message: `${e}` });
        }
        return { type, state: { instance, action_result: { status: 'DONE' } } };
    }

    updateState(val, instance) {
        const { id, capabilities, properties } = this.data;
        try {
            const cp = [...capabilities, ...properties].find(cp => cp.state && cp.state.instance === instance);
            if (cp == undefined) throw new Error(`Can't find instance '${instance}' in device '${id}'`);
            const actType = String(cp.type).split('.')[2];
            const value = this.getMappedValue(val, actType, false);
            cp.state = { instance, value: convertToYandexValue(value, actType) };
        } catch (e) {
            logger.log('error', { message: `${e}` });
        }
    }

    /* ----------- DEFAULT DEVICE TEMPLATES (полный список) ----------- */
    static getDefaultTemplates() {
        return [
            /* existing ones up to humidifier (kept concise) */
            {
                type: 'devices.types.camera',
                capabilities: [
                    { type: 'devices.capabilities.on_off' },
                    { type: 'devices.capabilities.video_stream' }
                ],
                properties: []
            },
            {
                type: 'devices.types.cooking',
                capabilities: [
                    { type: 'devices.capabilities.on_off' },
                    {
                        type: 'devices.capabilities.mode',
                        parameters: {
                            instance: 'program',
                            modes: [
                                { value: 'one' }, { value: 'two' }, { value: 'three' },
                                { value: 'four' }, { value: 'five' }, { value: 'six' },
                                { value: 'seven' }, { value: 'eight' }, { value: 'nine' },
                                { value: 'ten' }, { value: 'express' }, { value: 'normal' }
                            ]
                        }
                    },
                    { type: 'devices.capabilities.range', parameters: { instance: 'temperature', range: { min: 0, max: 300 } } },
                    { type: 'devices.capabilities.toggle', parameters: { instance: 'controls_locked' } },
                    { type: 'devices.capabilities.toggle', parameters: { instance: 'keep_warm' } },
                    { type: 'devices.capabilities.toggle', parameters: { instance: 'pause' } }
                ],
                properties: [
                    { type: 'devices.properties.float', parameters: { instance: 'temperature' } }
                ]
            },
            {
                type: 'devices.types.cooking.coffee_maker',
                capabilities: [
                    { type: 'devices.capabilities.on_off' },
                    {
                        type: 'devices.capabilities.mode',
                        parameters: {
                            instance: 'coffee_mode',
                            modes: [
                                { value: 'americano' }, { value: 'cappuccino' }, { value: 'double_espresso' },
                                { value: 'espresso' }, { value: 'latte' }
                            ]
                        }
                    },
                    {
                        type: 'devices.capabilities.mode',
                        parameters: {
                            instance: 'program',
                            modes: [
                                { value: 'one' }, { value: 'two' }, { value: 'three' },
                                { value: 'four' }, { value: 'five' }, { value: 'six' },
                                { value: 'seven' }, { value: 'eight' }, { value: 'nine' },
                                { value: 'ten' }
                            ]
                        }
                    }
                ],
                properties: [
                    { type: 'devices.properties.float', parameters: { instance: 'water_level' } },
                    { type: 'devices.properties.event', parameters: { instance: 'water_level' } }
                ]
            },
            {
                type: 'devices.types.cooking.kettle',
                capabilities: [
                    { type: 'devices.capabilities.color_setting' },
                    { type: 'devices.capabilities.on_off' },
                    {
                        type: 'devices.capabilities.mode',
                        parameters: {
                            instance: 'tea_mode',
                            modes: [
                                { value: 'black_tea' }, { value: 'flower_tea' }, { value: 'green_tea' },
                                { value: 'herbal_tea' }, { value: 'oolong_tea' }, { value: 'puerh_tea' },
                                { value: 'red_tea' }, { value: 'white_tea' }
                            ]
                        }
                    },
                    { type: 'devices.capabilities.range', parameters: { instance: 'temperature', range: { min: 0, max: 100 } } },
                    { type: 'devices.capabilities.toggle', parameters: { instance: 'backlight' } },
                    { type: 'devices.capabilities.toggle', parameters: { instance: 'controls_locked' } },
                    { type: 'devices.capabilities.toggle', parameters: { instance: 'keep_warm' } }
                ],
                properties: [
                    { type: 'devices.properties.float', parameters: { instance: 'temperature' } },
                    { type: 'devices.properties.float', parameters: { instance: 'water_level' } },
                    { type: 'devices.properties.event', parameters: { instance: 'water_level' } }
                ]
            },
            {
                type: 'devices.types.cooking.multicooker',
                capabilities: [
                    { type: 'devices.capabilities.on_off' },
                    { type: 'devices.capabilities.toggle', parameters: { instance: 'controls_locked' } },
                    { type: 'devices.capabilities.toggle', parameters: { instance: 'keep_warm' } },
                    { type: 'devices.capabilities.range', parameters: { instance: 'temperature', range: { min: 0, max: 200 } } },
                    { type: 'devices.capabilities.mode', parameters: { instance: 'program' } }
                ],
                properties: []
            },
            {
                type: 'devices.types.dishwasher',
                capabilities: [
                    { type: 'devices.capabilities.on_off' },
                    { type: 'devices.capabilities.toggle', parameters: { instance: 'controls_locked' } },
                    {
                        type: 'devices.capabilities.mode',
                        parameters: {
                            instance: 'dishwashing',
                            modes: [
                                { value: 'auto' }, { value: 'eco' }, { value: 'quiet' },
                                { value: 'express' }, { value: 'glass' }, { value: 'intensive' },
                                { value: 'pre_rinse' }
                            ]
                        }
                    }
                ],
                properties: []
            },
            {
                type: 'devices.types.humidifier',
                capabilities: [
                    { type: 'devices.capabilities.on_off' },
                    {
                        type: 'devices.capabilities.mode',
                        parameters: {
                            instance: 'fan_speed',
                            modes: [
                                { value: 'auto' }, { value: 'high' }, { value: 'low' },
                                { value: 'medium' }, { value: 'quiet' }, { value: 'turbo' }
                            ]
                        }
                    },
                    { type: 'devices.capabilities.range', parameters: { instance: 'humidity', range: { min: 0, max: 100 } } },
                    { type: 'devices.capabilities.toggle', parameters: { instance: 'ionization' } }
                ],
                properties: [
                    { type: 'devices.properties.float', parameters: { instance: 'humidity' } },
                    { type: 'devices.properties.float', parameters: { instance: 'temperature' } },
                    { type: 'devices.properties.float', parameters: { instance: 'water_level' } },
                    { type: 'devices.properties.event', parameters: { instance: 'water_level' } }
                ]
            },

            /* ---- ADDED BLOCK: iron, lights ---- */
            {
                type: 'devices.types.iron',
                capabilities: [
                    { type: 'devices.capabilities.on_off' },
                    { type: 'devices.capabilities.range', parameters: { instance: 'temperature', range: { min: 0, max: 300 } } },
                    {
                        type: 'devices.capabilities.mode',
                        parameters: {
                            instance: 'program',
                            modes: [
                                { value: 'turbo' }, { value: 'eco' }, { value: 'steam' },
                                { value: 'auto' }, { value: 'one' }, { value: 'two' }
                            ]
                        }
                    }
                ],
                properties: []
            },
            {
                type: 'devices.types.light',
                capabilities: [
                    { type: 'devices.capabilities.on_off' },
                    { type: 'devices.capabilities.color_setting' },
                    { type: 'devices.capabilities.range', parameters: { instance: 'brightness', range: { min: 0, max: 100 } } },
                    { type: 'devices.capabilities.toggle', parameters: { instance: 'backlight' } }
                ],
                properties: []
            },
            {
                type: 'devices.types.light.lamp',
                capabilities: [
                    { type: 'devices.capabilities.on_off' },
                    { type: 'devices.capabilities.color_setting' },
                    { type: 'devices.capabilities.range', parameters: { instance: 'brightness', range: { min: 0, max: 100 } } },
                    { type: 'devices.capabilities.toggle', parameters: { instance: 'backlight' } }
                ],
                properties: []
            },
            {
                type: 'devices.types.light.ceiling',
                capabilities: [
                    { type: 'devices.capabilities.on_off' },
                    { type: 'devices.capabilities.color_setting' },
                    { type: 'devices.capabilities.range', parameters: { instance: 'brightness', range: { min: 0, max: 100 } } },
                    { type: 'devices.capabilities.toggle', parameters: { instance: 'backlight' } }
                ],
                properties: []
            },
            {
                type: 'devices.types.light.strip',
                capabilities: [
                    { type: 'devices.capabilities.on_off' },
                    { type: 'devices.capabilities.color_setting' },
                    { type: 'devices.capabilities.range', parameters: { instance: 'brightness', range: { min: 0, max: 100 } } }
                ],
                properties: []
            },

            /* ---- ADDED BLOCK: media_device family ---- */
            {
                type: 'devices.types.media_device',
                capabilities: [
                    { type: 'devices.capabilities.on_off' },
                    {
                        type: 'devices.capabilities.mode',
                        parameters: {
                            instance: 'input_source',
                            modes: [
                                { value: 'one' }, { value: 'two' }, { value: 'three' }, { value: 'four' },
                                { value: 'five' }, { value: 'six' }, { value: 'seven' }, { value: 'eight' },
                                { value: 'nine' }, { value: 'ten' }
                            ]
                        }
                    },
                    { type: 'devices.capabilities.range', parameters: { instance: 'channel', range: { min: 0, max: 9999 } } },
                    { type: 'devices.capabilities.range', parameters: { instance: 'volume', range: { min: 0, max: 100 } } },
                    { type: 'devices.capabilities.toggle', parameters: { instance: 'mute' } },
                    { type: 'devices.capabilities.toggle', parameters: { instance: 'pause' } }
                ],
                properties: []
            },
            {
                type: 'devices.types.media_device.receiver',
                capabilities: [
                    { type: 'devices.capabilities.on_off' },
                    { type: 'devices.capabilities.range', parameters: { instance: 'channel', range: { min: 0, max: 9999 } } },
                    { type: 'devices.capabilities.range', parameters: { instance: 'volume', range: { min: 0, max: 100 } } },
                    {
                        type: 'devices.capabilities.mode',
                        parameters: {
                            instance: 'input_source',
                            modes: [
                                { value: 'one' }, { value: 'two' }, { value: 'three' }, { value: 'four' },
                                { value: 'five' }, { value: 'six' }, { value: 'seven' }, { value: 'eight' },
                                { value: 'nine' }, { value: 'ten' }
                            ]
                        }
                    },
                    { type: 'devices.capabilities.toggle', parameters: { instance: 'mute' } },
                    { type: 'devices.capabilities.toggle', parameters: { instance: 'pause' } }
                ],
                properties: []
            },
            {
                type: 'devices.types.media_device.tv',
                capabilities: [
                    { type: 'devices.capabilities.on_off' },
                    {
                        type: 'devices.capabilities.mode',
                        parameters: {
                            instance: 'input_source',
                            modes: [
                                { value: 'one' }, { value: 'two' }, { value: 'three' }, { value: 'four' },
                                { value: 'five' }, { value: 'six' }, { value: 'seven' }, { value: 'eight' },
                                { value: 'nine' }, { value: 'ten' }
                            ]
                        }
                    },
                    { type: 'devices.capabilities.range', parameters: { instance: 'channel', range: { min: 0, max: 9999 } } },
                    { type: 'devices.capabilities.range', parameters: { instance: 'volume', range: { min: 0, max: 100 } } },
                    { type: 'devices.capabilities.toggle', parameters: { instance: 'backlight' } },
                    { type: 'devices.capabilities.toggle', parameters: { instance: 'controls_locked' } },
                    { type: 'devices.capabilities.toggle', parameters: { instance: 'mute' } },
                    { type: 'devices.capabilities.toggle', parameters: { instance: 'pause' } }
                ],
                properties: []
            },
            {
                type: 'devices.types.media_device.tv_box',
                capabilities: [
                    { type: 'devices.capabilities.on_off' },
                    { type: 'devices.capabilities.range', parameters: { instance: 'channel', range: { min: 0, max: 9999 } } },
                    { type: 'devices.capabilities.range', parameters: { instance: 'volume', range: { min: 0, max: 100 } } },
                    { type: 'devices.capabilities.toggle', parameters: { instance: 'mute' } },
                    { type: 'devices.capabilities.toggle', parameters: { instance: 'pause' } }
                ],
                properties: []
            },

            /* ---- ADDED BLOCK: openable ---- */
            {
                type: 'devices.types.openable',
                capabilities: [
                    { type: 'devices.capabilities.on_off' },
                    {
                        type: 'devices.capabilities.mode',
                        parameters: {
                            instance: 'work_speed',
                            modes: [
                                { value: 'fast' }, { value: 'medium' }, { value: 'slow' }
                            ]
                        }
                    },
                    { type: 'devices.capabilities.range', parameters: { instance: 'open', range: { min: 0, max: 100 } } }
                ],
                properties: [
                    { type: 'devices.properties.event', parameters: { instance: 'open' } }
                ]
            },
            {
                type: 'devices.types.openable.curtain',
                capabilities: [
                    { type: 'devices.capabilities.on_off' },
                    {
                        type: 'devices.capabilities.mode',
                        parameters: {
                            instance: 'work_speed',
                            modes: [{ value: 'fast' }, { value: 'medium' }, { value: 'slow' }]
                        }
                    },
                    { type: 'devices.capabilities.range', parameters: { instance: 'open', range: { min: 0, max: 100 } } }
                ],
                properties: [
                    { type: 'devices.properties.event', parameters: { instance: 'open' } }
                ]
            },
            {
                type: 'devices.types.openable.valve',
                capabilities: [
                    { type: 'devices.capabilities.on_off' },
                    { type: 'devices.capabilities.range', parameters: { instance: 'open', range: { min: 0, max: 100 } } }
                ],
                properties: []
            },

            /* ---- ADDED BLOCK: pet devices ---- */
            {
                type: 'devices.types.pet_drinking_fountain',
                capabilities: [
                    { type: 'devices.capabilities.on_off' }
                ],
                properties: [
                    { type: 'devices.properties.event', parameters: { instance: 'water_level', modes: [{ value: 'empty' }, { value: 'low' }, { value: 'normal' }] } },
                    { type: 'devices.properties.float', parameters: { instance: 'water_level', unit: 'unit.percent' } }
                ]
            },
            {
                type: 'devices.types.pet_feeder',
                capabilities: [
                    { type: 'devices.capabilities.on_off' }
                ],
                properties: [
                    { type: 'devices.properties.event', parameters: { instance: 'food_level', modes: [{ value: 'empty' }, { value: 'low' }, { value: 'normal' }] } },
                    { type: 'devices.properties.float', parameters: { instance: 'food_level', unit: 'unit.percent' } }
                ]
            },

            /* ---- ADDED BLOCK: purifier ---- */
            {
                type: 'devices.types.purifier',
                capabilities: [
                    { type: 'devices.capabilities.on_off' },
                    {
                        type: 'devices.capabilities.mode',
                        parameters: {
                            instance: 'fan_speed',
                            modes: [
                                { value: 'auto' }, { value: 'high' }, { value: 'low' },
                                { value: 'medium' }, { value: 'quiet' }, { value: 'turbo' }
                            ]
                        }
                    },
                    { type: 'devices.capabilities.toggle', parameters: { instance: 'ionization' } }
                ],
                properties: [
                    { type: 'devices.properties.float', parameters: { instance: 'temperature' } }
                ]
            },

            /* ---- ADDED BLOCK: sensors ---- */
            {
                type: 'devices.types.sensor',
                capabilities: [],
                properties: [
                    { type: 'devices.properties.event', parameters: { instance: 'battery_level' } },
                    { type: 'devices.properties.event', parameters: { instance: 'button' } },
                    { type: 'devices.properties.event', parameters: { instance: 'gas' } },
                    { type: 'devices.properties.event', parameters: { instance: 'motion' } },
                    { type: 'devices.properties.event', parameters: { instance: 'open' } },
                    { type: 'devices.properties.event', parameters: { instance: 'smoke' } },
                    { type: 'devices.properties.event', parameters: { instance: 'vibration' } },
                    { type: 'devices.properties.event', parameters: { instance: 'water_level' } },
                    { type: 'devices.properties.event', parameters: { instance: 'water_leak' } },
                    { type: 'devices.properties.float', parameters: { instance: 'battery_level' } },
                    { type: 'devices.properties.float', parameters: { instance: 'co2_level' } },
                    { type: 'devices.properties.float', parameters: { instance: 'humidity' } },
                    { type: 'devices.properties.float', parameters: { instance: 'illumination' } },
                    { type: 'devices.properties.float', parameters: { instance: 'pm1_density' } },
                    { type: 'devices.properties.float', parameters: { instance: 'pm2.5_density' } },
                    { type: 'devices.properties.float', parameters: { instance: 'pm10_density' } },
                    { type: 'devices.properties.float', parameters: { instance: 'pressure' } },
                    { type: 'devices.properties.float', parameters: { instance: 'temperature' } },
                    { type: 'devices.properties.float', parameters: { instance: 'tvoc' } },
                    { type: 'devices.properties.float', parameters: { instance: 'water_level' } }
                ]
            },
            { type: 'devices.types.sensor.button', capabilities: [], properties: [{ type: 'devices.properties.event', parameters: { instance: 'button' } }] },
            { type: 'devices.types.sensor.climate', capabilities: [], properties: [{ type: 'devices.properties.float', parameters: { instance: 'temperature' } }, { type: 'devices.properties.float', parameters: { instance: 'humidity' } }] },
            { type: 'devices.types.sensor.gas', capabilities: [], properties: [{ type: 'devices.properties.event', parameters: { instance: 'gas' } }] },
            { type: 'devices.types.sensor.illumination', capabilities: [], properties: [{ type: 'devices.properties.float', parameters: { instance: 'illumination' } }] },
            { type: 'devices.types.sensor.motion', capabilities: [], properties: [{ type: 'devices.properties.event', parameters: { instance: 'motion' } }] },
            { type: 'devices.types.sensor.open', capabilities: [], properties: [{ type: 'devices.properties.event', parameters: { instance: 'open' } }] },
            { type: 'devices.types.sensor.smoke', capabilities: [], properties: [{ type: 'devices.properties.event', parameters: { instance: 'smoke' } }] },
            { type: 'devices.types.sensor.vibration', capabilities: [], properties: [{ type: 'devices.properties.event', parameters: { instance: 'vibration' } }] },
            { type: 'devices.types.sensor.water_leak', capabilities: [], properties: [{ type: 'devices.properties.event', parameters: { instance: 'water_leak' } }] },

            /* ---- ADDED BLOCK: smart meters ---- */
            {
                type: 'devices.types.smart_meter',
                capabilities: [],
                properties: [{ type: 'devices.properties.float', parameters: { instance: 'meter' } }]
            },
            { type: 'devices.types.smart_meter.cold_water', capabilities: [], properties: [{ type: 'devices.properties.float', parameters: { instance: 'water_meter', unit: 'unit.cubic_meter' } }] },
            { type: 'devices.types.smart_meter.electricity', capabilities: [], properties: [{ type: 'devices.properties.float', parameters: { instance: 'electricity_meter', unit: 'unit.kilowatt_hour' } }] },
            { type: 'devices.types.smart_meter.gas', capabilities: [], properties: [{ type: 'devices.properties.float', parameters: { instance: 'gas_meter', unit: 'unit.cubic_meter' } }] },
            { type: 'devices.types.smart_meter.heat', capabilities: [], properties: [{ type: 'devices.properties.float', parameters: { instance: 'heat_meter', unit: 'unit.gigacalorie' } }] },
            { type: 'devices.types.smart_meter.hot_water', capabilities: [], properties: [{ type: 'devices.properties.float', parameters: { instance: 'water_meter', unit: 'unit.cubic_meter' } }] },

            /* ---- ADDED BLOCK: socket & switch ---- */
            {
                type: 'devices.types.socket',
                capabilities: [
                    { type: 'devices.capabilities.color_setting' },
                    { type: 'devices.capabilities.on_off' },
                    { type: 'devices.capabilities.toggle', parameters: { instance: 'backlight' } }
                ],
                properties: [
                    { type: 'devices.properties.float', parameters: { instance: 'amperage' } },
                    { type: 'devices.properties.float', parameters: { instance: 'power' } },
                    { type: 'devices.properties.float', parameters: { instance: 'voltage' } }
                ]
            },
            {
                type: 'devices.types.switch',
                capabilities: [
                    { type: 'devices.capabilities.on_off' },
                    { type: 'devices.capabilities.toggle', parameters: { instance: 'backlight' } }
                ],
                properties: [
                    { type: 'devices.properties.float', parameters: { instance: 'amperage' } },
                    { type: 'devices.properties.float', parameters: { instance: 'power' } }
                ]
            },
            {
                type: 'devices.types.switch.relay',
                capabilities: [
                    { type: 'devices.capabilities.on_off' }
                ],
                properties: []
            },

            /* ---- ADDED BLOCK: thermostat family ---- */
            {
                type: 'devices.types.thermostat',
                capabilities: [
                    { type: 'devices.capabilities.on_off' },
                    { type: 'devices.capabilities.range', parameters: { instance: 'temperature', range: { min: 0, max: 40 } } },
                    {
                        type: 'devices.capabilities.mode',
                        parameters: {
                            instance: 'fan_speed',
                            modes: [
                                { value: 'auto' }, { value: 'high' }, { value: 'low' }, { value: 'medium' }, { value: 'quiet' }, { value: 'turbo' }
                            ]
                        }
                    },
                    {
                        type: 'devices.capabilities.mode',
                        parameters: {
                            instance: 'thermostat',
                            modes: [
                                { value: 'auto' }, { value: 'cool' }, { value: 'dry' }, { value: 'fan_only' }, { value: 'heat' }
                            ]
                        }
                    },
                    {
                        type: 'devices.capabilities.mode',
                        parameters: {
                            instance: 'heat',
                            modes: [
                                { value: 'auto' }, { value: 'max' }, { value: 'min' }, { value: 'normal' }, { value: 'turbo' }
                            ]
                        }
                    },
                    { type: 'devices.capabilities.toggle', parameters: { instance: 'oscillation' } }
                ],
                properties: [
                    { type: 'devices.properties.float', parameters: { instance: 'pressure' } },
                    { type: 'devices.properties.float', parameters: { instance: 'temperature' } }
                ]
            },
            {
                type: 'devices.types.thermostat.ac',
                capabilities: [
                    { type: 'devices.capabilities.on_off' },
                    { type: 'devices.capabilities.range', parameters: { instance: 'temperature', range: { min: 16, max: 30 } } },
                    {
                        type: 'devices.capabilities.mode',
                        parameters: {
                            instance: 'fan_speed',
                            modes: [{ value: 'auto' }, { value: 'high' }, { value: 'low' }, { value: 'medium' }, { value: 'quiet' }, { value: 'turbo' }]
                        }
                    },
                    {
                        type: 'devices.capabilities.mode',
                        parameters: {
                            instance: 'swing',
                            modes: [{ value: 'auto' }, { value: 'horizontal' }, { value: 'stationary' }, { value: 'vertical' }]
                        }
                    },
                    {
                        type: 'devices.capabilities.mode',
                        parameters: {
                            instance: 'thermostat',
                            modes: [{ value: 'auto' }, { value: 'cool' }, { value: 'dry' }, { value: 'eco' }, { value: 'fan_only' }, { value: 'heat' }]
                        }
                    },
                    { type: 'devices.capabilities.toggle', parameters: { instance: 'ionization' } },
                    { type: 'devices.capabilities.toggle', parameters: { instance: 'oscillation' } }
                ],
                properties: [
                    { type: 'devices.properties.float', parameters: { instance: 'temperature' } }
                ]
            },

            /* ---- ADDED BLOCK: vacuum_cleaner ---- */
            {
                type: 'devices.types.vacuum_cleaner',
                capabilities: [
                    { type: 'devices.capabilities.on_off' },
                    {
                        type: 'devices.capabilities.mode',
                        parameters: {
                            instance: 'cleanup_mode',
                            modes: [
                                { value: 'auto' }, { value: 'eco' }, { value: 'express' }, { value: 'normal' },
                                { value: 'quiet' }, { value: 'wet_cleaning' }, { value: 'dry_cleaning' }, { value: 'mixed_cleaning' }
                            ]
                        }
                    },
                    {
                        type: 'devices.capabilities.mode',
                        parameters: {
                            instance: 'work_speed',
                            modes: [
                                { value: 'auto' }, { value: 'fast' }, { value: 'medium' }, { value: 'slow' }, { value: 'turbo' }
                            ]
                        }
                    },
                    { type: 'devices.capabilities.toggle', parameters: { instance: 'pause' } }
                ],
                properties: [
                    { type: 'devices.properties.float', parameters: { instance: 'water_level' } },
                    { type: 'devices.properties.float', parameters: { instance: 'battery_level' } },
                    { type: 'devices.properties.event', parameters: { instance: 'water_level' } },
                    { type: 'devices.properties.event', parameters: { instance: 'battery_level' } }
                ]
            },

            /* ---- ADDED BLOCK: ventilation ---- */
            {
                type: 'devices.types.ventilation',
                capabilities: [
                    { type: 'devices.capabilities.on_off' },
                    { type: 'devices.capabilities.range', parameters: { instance: 'temperature', range: { min: 0, max: 50 } } },
                    {
                        type: 'devices.capabilities.mode',
                        parameters: {
                            instance: 'fan_speed',
                            modes: [{ value: 'auto' }, { value: 'high' }, { value: 'low' }, { value: 'medium' }, { value: 'quiet' }, { value: 'turbo' }]
                        }
                    },
                    {
                        type: 'devices.capabilities.mode',
                        parameters: {
                            instance: 'ventilation_mode',
                            modes: [{ value: 'auto' }, { value: 'supply_air' }, { value: 'extraction_air' }]
                        }
                    },
                    {
                        type: 'devices.capabilities.mode',
                        parameters: {
                            instance: 'thermostat',
                            modes: [{ value: 'auto' }, { value: 'fan_only' }, { value: 'heat' }]
                        }
                    }
                ],
                properties: [
                    { type: 'devices.properties.float', parameters: { instance: 'temperature' } },
                    { type: 'devices.properties.float', parameters: { instance: 'co2_level' } },
                    { type: 'devices.properties.float', parameters: { instance: 'tvoc' } },
                    { type: 'devices.properties.float', parameters: { instance: 'pm1_density' } },
                    { type: 'devices.properties.float', parameters: { instance: 'pm2.5_density' } },
                    { type: 'devices.properties.float', parameters: { instance: 'pm10_density' } }
                ]
            },
            {
                type: 'devices.types.ventilation.fan',
                capabilities: [
                    { type: 'devices.capabilities.on_off' },
                    { type: 'devices.capabilities.mode', parameters: { instance: 'fan_speed', modes: [{ value: 'low' }, { value: 'medium' }, { value: 'high' }, { value: 'turbo' }] } },
                    { type: 'devices.capabilities.toggle', parameters: { instance: 'oscillation' } }
                ],
                properties: []
            },

            /* ---- ADDED BLOCK: washing_machine ---- */
            {
                type: 'devices.types.washing_machine',
                capabilities: [
                    { type: 'devices.capabilities.on_off' },
                    { type: 'devices.capabilities.toggle', parameters: { instance: 'pause' } },
                    { type: 'devices.capabilities.toggle', parameters: { instance: 'controls_locked' } },
                    { type: 'devices.capabilities.mode', parameters: { instance: 'program', modes: [{ value: 'one' }, { value: 'two' }, { value: 'three' }, { value: 'four' }, { value: 'five' }, { value: 'six' }, { value: 'seven' }, { value: 'eight' }, { value: 'nine' }, { value: 'ten' }, { value: 'express' }] } }
                ],
                properties: []
            },

            /* ---- ADDED BLOCK: other (placeholder) ---- */
            {
                type: 'devices.types.other',
                capabilities: [],
                properties: []
            }
        ];
    }
}

module.exports = Device;
